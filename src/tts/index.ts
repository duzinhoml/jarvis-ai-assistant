import { speak, speakStream } from "./speech.js";
import {
  stopKokoroPlayback,
  shutdownKokoroWorker,
  configureNativePlayback,
  playGeneratedSpeech,
} from "./kokoro.js";
import { streamSpeechSentences } from "./streamText.js";

export {
  speak,
  speakStream,
  stopKokoroPlayback,
  shutdownKokoroWorker,
  configureNativePlayback,
  playGeneratedSpeech,
  streamSpeechSentences,
};
