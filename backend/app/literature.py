"""Project-local papers, page citations and lexical retrieval."""
import hashlib
import re
import unicodedata
from collections import Counter
from io import BytesIO
from math import log
from pathlib import Path
from urllib.parse import quote
from urllib.parse import urlparse
from uuid import uuid4

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Response, UploadFile
from fastapi.responses import RedirectResponse
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from .database import session
from .models import Paper, Project, Record, WORKSPACE_ID
from .services import begin_write, get_owned, now

router = APIRouter(prefix="/projects/{project_id}/literature")
MAX_FILE = 20 * 1024 * 1024
RECORD_FIELDS = ("title", "plain_text", "conditions", "results", "thoughts", "next_steps")


def extract(raw, suffix):
    title = ""
    try:
        if suffix == ".pdf":
            if not raw.startswith(b"%PDF-"):
                raise ValueError
            reader = PdfReader(BytesIO(raw))
            if reader.is_encrypted:
                raise HTTPException(422, "请上传未加密的 PDF。")
            pages = len(reader.pages)
            if reader.metadata and isinstance(reader.metadata.title, str):
                title = reader.metadata.title
            texts = (page.extract_text() for page in reader.pages)
        else:
            if b"\0" in raw:
                raise ValueError
            texts = raw.decode("utf-8-sig").split("\f", 300)
            pages = len(texts)
        if pages > 300:
            raise HTTPException(413, "每份文献最多 300 页。")
        chunks = []
        total = 0
        for number, text in enumerate(texts, 1):
            total += len(text)
            if total > 1_000_000:
                raise HTTPException(413, "每份文献最多提取 100 万字。")
            text = re.sub(r"(?<=[a-z])-\s*\n(?=[a-z])", "", text)
            text = " ".join(text.split())
            start = 0
            while start < len(text):
                end = start + 600
                if end < len(text):
                    boundary = max(text.rfind(mark, start + 300, end) for mark in ("。", "！", "？", ". ", "? ", "! "))
                    if boundary < 0:
                        boundary = text.rfind(" ", start + 300, end)
                    if boundary >= 0:
                        end = boundary + 1
                excerpt = text[start:end].strip()
                if any(ch.isalnum() for ch in excerpt):
                    chunks.append([number, excerpt])
                start = end
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(422, "无法读取文献，请检查 PDF 或使用 UTF-8 文本。") from error
    if not chunks:
        raise HTTPException(422, "未提取到正文。扫描件请先识别文字后再上传。")
    return title.strip(), pages, chunks


def metadata(row):
    return {key: getattr(row, key) for key in ("id", "title", "filename", "pages", "size_bytes", "created_at", "details")}


@router.get("")
def papers(project_id: str, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    query = select(Paper).where(Paper.project_id == project_id).order_by(Paper.created_at.desc(), Paper.id)
    return [metadata(row) for row in db.scalars(query)]


@router.post("", status_code=201)
def upload(project_id: str, file: UploadFile, response: Response, title: str = Form("", max_length=240), db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    filename = Path((file.filename or "").replace("\\", "/")).name
    suffix = Path(filename).suffix.lower()
    if suffix not in {".pdf", ".txt", ".md"}:
        raise HTTPException(415, "支持 PDF、TXT 和 Markdown 文献。")
    if len(filename) > 255:
        raise HTTPException(422, "文件名最多 255 字。")
    raw = file.file.read(MAX_FILE + 1)
    if len(raw) > MAX_FILE:
        raise HTTPException(413, "每份文献最大 20 MB。")
    digest = hashlib.sha256(raw).hexdigest()
    existing = select(Paper).where(Paper.project_id == project_id, Paper.digest == digest)
    previous = db.scalar(existing)
    if not previous:
        # Parse outside the SQLite writer lock, then recheck for concurrent uploads.
        db.rollback()
        extracted, pages, chunks = extract(raw, suffix)
        begin_write(db)
        previous = db.scalar(existing)
    if previous:
        response.status_code = 200
        return metadata(previous)
    row = Paper(id=str(uuid4()), project_id=project_id, digest=digest, title=(title.strip() or extracted or Path(filename).stem)[:240],
                filename=filename, pages=pages, size_bytes=len(raw), content=raw, chunks=chunks, created_at=now())
    db.add(row)
    db.commit()
    return metadata(row)


def paper_for_project(db, project_id, paper_id):
    get_owned(db, Project, project_id)
    row = db.scalar(select(Paper).where(Paper.project_id == project_id, Paper.id == paper_id))
    if not row:
        raise HTTPException(404, "课题中没有这份文献。")
    return row


@router.get("/{paper_id}/file")
def original(project_id: str, paper_id: str, db: Session = Depends(session)):
    row = paper_for_project(db, project_id, paper_id)
    source_url = (row.details or {}).get("source_url", "")
    if not row.filename.lower().endswith(".pdf") and urlparse(source_url).scheme in {"http", "https"} and urlparse(source_url).hostname:
        return RedirectResponse(source_url, status_code=302, headers={"Cache-Control": "no-store"})
    media = "application/pdf" if row.filename.lower().endswith(".pdf") else "text/plain"
    return Response(row.content, media_type=media, headers={"Content-Disposition": "inline; filename*=UTF-8''" + quote(row.filename),
                    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})


@router.delete("/{paper_id}")
def delete_paper(project_id: str, paper_id: str, db: Session = Depends(session)):
    begin_write(db)
    db.delete(paper_for_project(db, project_id, paper_id))
    db.commit()
    return {"id": paper_id}


# Normalize a small bilingual glossary before English word / Chinese bigram tokenization.
CONCEPTS = {
    "evaporation": r"蒸发|evaporat(?:e[ds]?|ion|ing|ive)",
    "coalescence": r"聚并|液滴合并", "droplet": r"液滴|水滴|droplets?", "ethanol": r"乙醇|酒精",
    "glycerol": r"甘油|丙三醇|glycerine?",
    "diffusion": r"扩散(?:系数)?|diffusivit(?:y|ies)", "viscosity": r"[黏粘]度|viscosities",
    "surface_tension": r"表面张力|surface[- ]tensions?", "mole_fraction": r"摩尔分数|mole[- ]fractions?",
    "mass_fraction": r"质量分数|mass[- ]fractions?", "supercooled": r"过冷|supercooling",
    "stokes_einstein": r"斯托克斯[-–]?爱因斯坦|stokes[-– ]einstein",
    "contact_angle": r"接触角|contact[- ]angles?", "molecular_dynamics": r"分子动力学|molecular dynamics",
    "spreading": r"铺展", "retraction": r"回缩", "particle": r"粒子|颗粒|particles",
    "substrate": r"基底|基板|substrates", "volume": r"体积", "humidity": r"湿度", "temperature": r"温度",
    "composition": r"组[成分]", "radius": r"半径", "concentration": r"浓度", "mixing": r"混合过程",
}
STOP = set("the this that with from and are was were how what for in by on is to of as or at an it we be study data "
           "实验 研究 数据 分析 结果 文献 记录 课题 方法 样品 观察 测得 如何 哪些 这个 可能 通过 进行 条件 对照 发现 变化 影响".split())
UNITS = set("m2 mn nm ml pa mm cm mpa mol mg".split())
TOPICS = {"evaporation", "diffusion", "viscosity", "surface_tension", "coalescence", "stokes_einstein"}


def tokens(text):
    text = unicodedata.normalize("NFKC", text).lower()
    for term, pattern in CONCEPTS.items():
        text = re.sub(pattern, " " + term + " ", text)
    words = re.findall(r"[a-z][a-z0-9_]{1,39}", text)
    for group in re.findall(r"[\u3400-\u9fff]+", text):
        words.extend(group[i:i + 2] for i in range(len(group) - 1))
    return Counter(word for word in words if word not in STOP)


class Library:
    def __init__(self, db, project_id):
        query = select(Paper).options(undefer(Paper.chunks)).join(Project).where(
            Paper.project_id == project_id, Project.workspace_id == WORKSPACE_ID).order_by(Paper.created_at, Paper.id)
        self.rows = []
        self.df = Counter()
        for paper in db.scalars(query):
            for page, text in paper.chunks:
                counts = tokens(text)
                self.rows.append((paper, page, text, counts))
                self.df.update(counts.keys())
        self.average = sum(counts.total() for _, _, _, counts in self.rows) / max(len(self.rows), 1)

    def search(self, query, limit=8, automatic=False):
        if not self.rows:
            return []
        wanted = set(tokens(query))
        if automatic:
            wanted -= UNITS
        weights = {term: log(1 + (len(self.rows) - freq + 0.5) / (freq + 0.5)) + (term in TOPICS)
                   for term, freq in self.df.items() if term in wanted}
        maximum = sum(weights.values())
        ranked = []
        for paper, page, text, counts in self.rows:
            shared = counts.keys() & wanted
            if not shared:
                continue
            if automatic:
                if wanted & TOPICS and not shared & TOPICS:
                    continue
                specific = shared - {"temperature", "volume", "water", "concentration", "composition", "radius"}
                if not specific or (len(shared) == 1 and not shared & TOPICS and len(wanted) > 1):
                    continue
            # BM25 term saturation and passage length normalization. Scale by the query's attainable maximum.
            length = 1.2 * (0.25 + 0.75 * counts.total() / self.average)
            terms = sorted(shared, key=lambda word: (-weights[word], word))
            score = sum(weights[t] * counts[t] / (counts[t] + length) for t in terms) / maximum
            ranked.append({"paper_id": paper.id, "title": paper.title, "filename": paper.filename, "page": page,
                           "text": text, "matched_terms": [t.replace("_", " ") for t in terms[:6]], "score": max(1, round(100 * score))})
        hits = []
        for row in sorted(ranked, key=lambda hit: -hit["score"]):
            if automatic and any(item["paper_id"] == row["paper_id"] for item in hits):
                continue
            hits.append(row)
            if len(hits) == limit:
                break
        return hits


@router.get("/search")
def search(project_id: str, q: str = Query(min_length=1, max_length=500), db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    return Library(db, project_id).search(q)


@router.get("/evidence")
def evidence(project_id: str, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    library = Library(db, project_id)
    query = select(Record).where(Record.project_id == project_id, Record.workspace_id == WORKSPACE_ID)
    items = []
    for record in db.scalars(query.order_by(Record.experiment_date.desc(), Record.updated_at.desc(), Record.id)):
        passages = library.search(" ".join(getattr(record, field) for field in RECORD_FIELDS), limit=3, automatic=True)
        summary = "没有找到足够相关的文献片段。"
        if passages:
            best = passages[0]
            common = "、".join(best["matched_terms"][:3])
            summary = f"记录与《{best['title']}》第 {best['page']} 页共同涉及 {common}。请核对两者的实验条件和适用范围。"
        items.append({"record_id": record.id, "record_version": record.version, "passages": passages, "summary": summary})
    return {"items": items}


def attach_passages(db, sources, question):
    libraries = {}
    used = set()
    for source in sources:
        project_id = source["id"] if source["kind"] == "project" else source["project_id"]
        if not project_id:
            continue
        if project_id not in libraries:
            libraries[project_id] = Library(db, project_id)
        fields = ("title", "goal", "description", "criteria") if source["kind"] == "project" else RECORD_FIELDS
        query = question + " " + " ".join(source[field] for field in fields)
        for match in libraries[project_id].search(query, limit=2, automatic=True):
            if match["paper_id"] in used:
                continue
            # Limit model context to the best matching sentence, not unrelated neighbours on the same page.
            sentences = re.split(r"(?<=[。！？])|(?<=[.!?])\s+", match["text"])
            terms = {term.replace(" ", "_") for term in match["matched_terms"]}
            sentence = max(sentences, key=lambda line: len(tokens(line).keys() & terms))
            words = tokens(sentence)
            match["text"] = sentence.strip()
            match["matched_terms"] = [term for term in match["matched_terms"] if term.replace(" ", "_") in words]
            source.setdefault("passages", []).append(match)
            used.add(match["paper_id"])
            if len(used) == 6:
                return
