// Reads the items of `{"name":[{…},{…}]}` one at a time while the text is
// still arriving, so the first can be used before the last is written.
// Pure module: no runtime globals.

/** Feed it text in any pieces; `push` returns each item that has just closed. */
export class JsonItems {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private item = "";

  push(text: string): unknown[] {
    const closed: unknown[] = [];
    for (const char of text) {
      const opens = !this.inString && (char === "{" || char === "[");
      if (opens) this.depth++;
      // Depth 1 is the reply, 2 its list, 3 an item.
      if (this.depth >= 3) this.item += char;
      if (this.escaped) this.escaped = false;
      else if (this.inString && char === "\\") this.escaped = true;
      else if (char === '"') this.inString = !this.inString;
      else if (!this.inString && (char === "}" || char === "]")) {
        this.depth--;
        if (this.depth === 2) {
          closed.push(JSON.parse(this.item));
          this.item = "";
        }
      }
    }
    return closed;
  }
}
