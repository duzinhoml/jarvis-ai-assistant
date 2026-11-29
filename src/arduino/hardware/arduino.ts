import { SerialPort } from "serialport";

const port = new SerialPort({
  path: "/dev/cu.usbmodem11401",
  baudRate: 9600,
  autoOpen: false,
});

const connection = async (): Promise<void> => {
  if (port.isOpen) return;

  await new Promise<void>((resolve, reject) => {
    port.open((error) => {
      error ? reject(error) : resolve();
    });
  });

  await new Promise((resolve) => setTimeout(resolve, 2000));
};

export const setLed = async (state: "ON" | "OFF"): Promise<void> => {
  await connection();

  await new Promise<void>((resolve, reject) => {
    port.write(`${state}\n`, "utf8", (error) => {
      error ? reject(error) : resolve();
    });
  });
};

export const displayJarvisOnline = async (): Promise<void> => {
  await connection();

  await new Promise<void>((resolve, reject) => {
    port.write("JARVIS_ONLINE\n", "utf8", (error) => {
      error ? reject(error) : resolve();
    });
  });
};

export const shutdownArduino = async (): Promise<void> => {
  if (!port.isOpen) return;

  await new Promise<void>((resolve, reject) => {
    port.write("JARVIS_OFFLINE\n", "utf8", (error) => {
      error ? reject(error) : resolve();
    });
  });

  await new Promise<void>((resolve, reject) => {
    port.drain((error) => (error ? reject(error) : resolve()));
  });

  await new Promise<void>((resolve, reject) => {
    port.close((error) => (error ? reject(error) : resolve()));
  });
};

export const displayJarvisState = async (
  state: "ONLINE" | "LISTENING" | "THINKING" | "SPEAKING",
): Promise<void> => {
  await connection();

  await new Promise<void>((resolve, reject) => {
    port.write(`JARVIS_${state}\n`, "utf8", (error) => {
      error ? reject(error) : resolve();
    });
  });
};

export const displayLcdFrame = async (top: string, bottom: string) => {
  const modifiedTop = top.slice(0, 16).padEnd(16, " ");
  const modifiedBottom = bottom.slice(0, 16).padEnd(16, " ");

  await connection();

  await new Promise<void>((resolve, reject) => {
    port.write(
      `LCD_FRAME:${modifiedTop}${modifiedBottom}\n`,
      "utf8",
      (error) => {
        error ? reject(error) : resolve();
      },
    );
  });
};

export const wrapLcdText = (text: string): string[] => {
  const lines: string[] = [];
  let currentLine: string = "";

  if (!text.trim().length) return [];
  const words: string[] = text.trim().split(/\s+/);

  for (let word of words) {
    if (word.length > 16) {
      if (currentLine.length) lines.push(currentLine);
      currentLine = "";
    }

    while (word.length > 16) {
      lines.push(word.slice(0, 16));
      word = word.slice(16);
    }

    const candidate: string = !currentLine.length
      ? word
      : `${currentLine} ${word}`;

    if (candidate.length <= 16) currentLine = candidate;
    else {
      lines.push(currentLine);
      currentLine = word;
    }
  }

  if (currentLine.length) lines.push(currentLine);

  return lines;
};

export const displayLcdResponse = async (
  text: string,
  signal?: AbortSignal,
): Promise<void> => {
  if (signal?.aborted) return;

  const lines = wrapLcdText(text);
  if (!lines.length) return;

  for (let i = 0; i < Math.max(1, lines.length - 1); ++i) {
    if (signal?.aborted) return;

    await displayLcdFrame(lines[i] ?? "", lines[i + 1] ?? "");
    await new Promise<void>((resolve) => setTimeout(resolve, 1200));
  }
};

port.on("error", (error) => console.error(error));
