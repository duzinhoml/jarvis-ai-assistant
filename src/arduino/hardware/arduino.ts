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

port.on("error", (error) => console.error(error));
