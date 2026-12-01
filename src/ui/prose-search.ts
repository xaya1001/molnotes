interface TextFragment {
  nodeIndex: number;
  start: number;
  end: number;
}

export function proseMatches(texts: string[], query: string): TextFragment[][] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(literal, "giu");
  const matches: TextFragment[][] = [];
  let nodeIndex = 0;
  let nodeStart = 0;
  for (const match of texts.join("").matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    const fragments: TextFragment[] = [];
    while (nodeStart < end) {
      const nodeEnd = nodeStart + texts[nodeIndex].length;
      if (nodeEnd > start && nodeEnd > nodeStart)
        fragments.push({
          nodeIndex,
          start: Math.max(start - nodeStart, 0),
          end: Math.min(end, nodeEnd) - nodeStart,
        });
      if (nodeEnd >= end) break;
      nodeIndex++;
      nodeStart = nodeEnd;
    }
    matches.push(fragments);
  }
  return matches;
}

export function highlightProse(
  root: HTMLElement,
  query: string,
): HTMLElement[] {
  const anchors: HTMLElement[] = [];
  let run: Text[] = [];
  function finishRun() {
    if (!run.length) return;
    const matches = proseMatches(
      run.map((node) => node.data),
      query,
    );
    // Apply marks from the end so earlier offsets still refer to the original nodes.
    const firstMarks = matches.reverse().map((fragments) => {
      const marks = fragments.map(({ nodeIndex, start, end }) => {
        const node = run[nodeIndex];
        if (end < node.length) node.splitText(end);
        const text = start > 0 ? node.splitText(start) : node;
        const mark = document.createElement("mark");
        mark.dataset.match = "";
        text.replaceWith(mark);
        mark.append(text);
        return mark;
      });
      return marks[0];
    });
    for (const mark of firstMarks.reverse()) anchors.push(mark);
    run = [];
  }

  function visit(element: Element) {
    for (const node of [...element.childNodes]) {
      if (node instanceof Text) run.push(node);
      if (!(node instanceof Element)) continue;
      if (node.matches(".katex,svg,.note-molecules,.note-diagram,.request")) {
        finishRun();
        continue;
      }
      const boundary = node.matches(
        "aside,blockquote,br,details,div,figcaption,figure,h2,h3,h4,h5,h6,hr,li,ol,p,pre,summary,table,td,th,ul",
      );
      if (boundary) finishRun();
      visit(node);
      if (boundary) finishRun();
    }
  }
  visit(root);
  finishRun();
  return anchors;
}
