export type CodingSessionHandoff = {
  content: string;
  updatedAt: string;
};

export type CodingSessionHandoffFile = {
  version: 1;
  note: CodingSessionHandoff | null;
};

export type CodingSessionHandoffSnapshot = {
  note: CodingSessionHandoff | null;
  revision: string | null;
};

export type CodingSessionHandoffSaveRequest = {
  content: string;
  expectedRevision: string | null;
};

export type CodingSessionHandoffSaveResult =
  | { status: "saved"; snapshot: CodingSessionHandoffSnapshot }
  | { status: "conflict"; snapshot: CodingSessionHandoffSnapshot };
