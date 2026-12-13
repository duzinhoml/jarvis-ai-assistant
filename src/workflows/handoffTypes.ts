export type CodingSessionHandoff = {
  content: string;
  updatedAt: string;
};

export type CodingSessionHandoffFile = {
  version: 1;
  note: CodingSessionHandoff | null;
};
