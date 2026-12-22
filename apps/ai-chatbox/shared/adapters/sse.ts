/**
 * SSE 前端缓冲解析器（传输层）
 *
 * 宿主 raw 模式按网络 chunk 推送原始字节；一条 SSE 事件可能跨多个 chunk，
 * 也可能一包多事件。本模块按空行切分事件并抽取 `data:` 行，JSON 语义解析
 * 交给适配层。
 */
export class SseBuffer {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk;
    return this.extractEvents();
  }

  flush(): string[] {
    const events = this.extractEvents();
    const rest = this.buffer.trim();
    if (!rest) return events;
    this.buffer = "";
    const data = extractDataLines(rest);
    return data ? [...events, data] : events;
  }

  private extractEvents(): string[] {
    let text = this.buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const events: string[] = [];
    let sep = text.indexOf("\n\n");
    while (sep !== -1) {
      const eventText = text.slice(0, sep);
      text = text.slice(sep + 2);
      const data = extractDataLines(eventText);
      if (data) events.push(data);
      sep = text.indexOf("\n\n");
    }
    this.buffer = text;
    return events;
  }
}

function extractDataLines(eventText: string): string | null {
  const lines: string[] = [];
  for (const line of eventText.split("\n")) {
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload) lines.push(payload);
    }
  }
  return lines.length ? lines.join("\n") : null;
}
