export type TimedLcdFrame = {
  atSeconds: number;
  top: string;
  bottom: string;
};

export const buildTimedLcdFrames = (
  characters: string[],
  startTimes: number[],
): TimedLcdFrame[] => {
  if (characters.length !== startTimes.length) {
    throw new Error(
      "Cannot build LCD timing: each character must have a matching start timestamp.",
    );
  }

  const text = characters.join("");
  const lines: { text: string; atSeconds: number }[] = [];
  let currentLine: string = "";
  let currentLineStart: number = 0;

  for (const match of text.matchAll(/\S+/g)) {
    let word = match[0];
    let wordStart = match.index;

    if (word.length > 16) {
      if (currentLine.length) {
        lines.push({
          text: currentLine,
          atSeconds: startTimes[currentLineStart] ?? 0,
        });
      }

      currentLine = "";
    }

    while (word.length > 16) {
      lines.push({
        text: word.slice(0, 16),
        atSeconds: startTimes[wordStart] ?? 0,
      });
      word = word.slice(16);
      wordStart += 16;
    }

    const candidate = !currentLine.length ? word : `${currentLine} ${word}`;

    if (candidate.length <= 16) {
      if (!currentLine.length) currentLineStart = wordStart;
      currentLine = candidate;
    } else {
      lines.push({
        text: currentLine,
        atSeconds: startTimes[currentLineStart] ?? 0,
      });
      currentLine = word;
      currentLineStart = wordStart;
    }
  }

  if (currentLine.length)
    lines.push({
      text: currentLine,
      atSeconds: startTimes[currentLineStart] ?? 0,
    });

  const frames: TimedLcdFrame[] = [];
  for (let i = 0; i < Math.max(1, lines.length - 1); ++i) {
    const line = lines[i];
    if (!line) break;

    frames.push({
      atSeconds: !frames.length ? 0 : line.atSeconds,
      top: line.text,
      bottom: lines[i + 1]?.text ?? "",
    });
  }

  return frames;
};
