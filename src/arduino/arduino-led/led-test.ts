import { createInterface } from "node:readline/promises";
import {
  setLed,
  shutdownArduino,
  displayLcdResponse,
} from "../hardware/arduino.js";

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
});

const main = async (): Promise<void> => {
  while (true) {
    const input = (await rl.question("Command (ON/OFF/exit/LCD): "))
      .trim()
      .toUpperCase();

    if (input === "EXIT") break;
    if (input === "ON" || input === "OFF") {
      await setLed(input);
    } else if (input === "LCD") {
      await displayLcdResponse("Your MacBook battery is currently at 85%.");
    } else {
      console.log("Invalid command");
    }
  }

  rl.close();
  await shutdownArduino();
};

main().catch(async (error) => {
  console.error("Serial communication error:", error);
  rl.close();
  await shutdownArduino();
});
