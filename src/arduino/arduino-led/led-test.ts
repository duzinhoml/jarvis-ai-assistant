import { SerialPort } from "serialport";
import { createInterface } from "node:readline/promises";

const port = new SerialPort({
  path: "/dev/cu.usbmodem11401",
  baudRate: 9600,
});

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
});

const main = async (): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    if (port.isOpen) return resolve();

    port.once("open", resolve);
    port.once("error", reject);
  });

  console.log("Arduino connected!");

  await new Promise((resolve) => setTimeout(resolve, 2000));

  while (true) {
    const input = (await rl.question("Command (ON/OFF/exit): "))
      .trim()
      .toUpperCase();

    if (input === "EXIT") break;
    if (input === "ON" || input === "OFF") {
      port.write(`${input}\n`);
    } else {
      console.log("Invalid command");
    }
  }

  rl.close();
  port.close();
};

main().catch((error) => {
  console.error("Serial communication error:", error);
  rl.close();
  if (port.isOpen) port.close();
});
