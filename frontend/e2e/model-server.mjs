import http from "node:http";

http
  .createServer(async (request, response) => {
    if (request.method === "GET") {
      response.end("ok");
      return;
    }
    const parts = [];
    for await (const part of request) parts.push(part);
    const body = JSON.parse(Buffer.concat(parts).toString());
    const last = body.messages.at(-1).content;
    if (body.stream === false && body.response_format?.type === "json_object") {
      const inputs = JSON.parse(body.messages[1].content);
      const current = inputs.records[0];
      const historical = inputs.records.find(
        (record) => record.source_id !== current.source_id && record.thoughts,
      );
      const question = inputs.context?.questions?.[0];
      const calculation = inputs.calculations?.find(
        (c) =>
          c.joint && c.control && c.status === "ok" && c.source_id === "R1",
      );
      const findings = question
        ? [
            {
              kind: "missing_evidence",
              title: "新计划仍缺待补测量",
              question_id: question.id,
              question_version: question.version,
              reason: "本轮计划与保存的问题有关。",
              limitations: "仍缺关键的对照。",
              suggestion: "请核对未安排的测量。",
              evidence: [
                { source_id: "R1", field: "title", quote: current.title },
              ],
            },
          ]
        : calculation
          ? [
              {
                kind: "comparability",
                title: "同源比较需要核对反例",
                reason: "按来源配对可以减少批次差异。",
                limitations: "其他条件未必一致。",
                suggestion: "复查反向样本和处理条件。",
                evidence: [
                  {
                    source_id: "R1",
                    field: "title",
                    quote: current.title,
                    calculation_id: calculation.id,
                    statement: calculation.statement,
                  },
                ],
              },
            ]
          : historical && current.results.includes("43%")
            ? [
                {
                  kind: "decision_review",
                  title: "换配方前，先复核处理时间",
                  reason:
                    "当前第二杯表现下降，历史缩短处理时间的决定值得重新核查。",
                  limitations: "现有资料不足以直接认定材料配方失效。",
                  suggestion:
                    "先对照前一轮处理时长，再安排控制条件一致的复验。",
                  evidence: [
                    {
                      source_id: current.source_id,
                      field: "results",
                      quote: current.results,
                    },
                    {
                      source_id: historical.source_id,
                      field: "thoughts",
                      quote: historical.thoughts,
                    },
                  ],
                },
              ]
            : [];
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  summary: findings.length
                    ? "新结果提示复核历史实验安排。"
                    : "本次未发现需要提醒的新线索。",
                  findings,
                }),
              },
            },
          ],
        }),
      );
      return;
    }
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const chunks = last.includes("记忆核验")
      ? [
          body.messages.some((item) => item.content.includes("MEMORY-42"))
            ? "此前的实验代号是 MEMORY-42。"
            : "没有收到之前的实验代号。",
        ]
      : last.includes("停止测试")
        ? Array.from(
            { length: 30 },
            () => "这是一段用于停止操作验收的测试回答。",
          )
        : [
            "根据选入的实验资料，",
            "应先核对同一样片的处理时长。",
            "\n\n可以设置对照实验验证这一解释。",
          ];
    let index = 0;
    const timer = setInterval(
      () => {
        if (index < chunks.length)
          response.write(
            "data: " +
              JSON.stringify({
                choices: [
                  { delta: { content: chunks[index++] }, finish_reason: null },
                ],
              }) +
              "\n\n",
          );
        else {
          clearInterval(timer);
          response.end(
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          );
        }
      },
      last.includes("停止测试") ? 500 : 70,
    );
    response.on("close", () => clearInterval(timer));
  })
  .listen(8004, "127.0.0.1");
