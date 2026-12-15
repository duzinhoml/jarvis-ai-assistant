import type { FinalScoreTeam, VerifiedCelticsGame } from "./types.js";

export const escapeSvgText = (value: string): string => {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
};

export const buildCelticsScorecard = (game: VerifiedCelticsGame): string => {
  let bostonCeltics: FinalScoreTeam;
  let opponent: FinalScoreTeam;

  if (game.homeTeam.id === "2") {
    bostonCeltics = game.homeTeam;
    opponent = game.awayTeam;
  } else {
    bostonCeltics = game.awayTeam;
    opponent = game.homeTeam;
  }

  const wonGame = bostonCeltics.score > opponent.score;

  const formattedDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(game.startsAt));

  const bostonName = escapeSvgText(bostonCeltics.displayName);
  const opponentName = escapeSvgText(opponent.displayName);

  const dateText = escapeSvgText(formattedDate);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350" role="img" aria-labelledby="scorecard-title scorecard-description">
  <title id="scorecard-title">Final: ${bostonName} ${bostonCeltics.score}, ${opponentName} ${opponent.score}</title>
  <desc id="scorecard-description">${dateText}. Boston ${wonGame ? "wins" : "falls"}. Score source: ESPN.</desc>
  <rect width="1080" height="1350" fill="#071c16"/>
  <path d="M760 0H1080V350Z" fill="#0c3327"/>
  <path d="M0 1120V1350H230Z" fill="#0c3327"/>
  <rect x="80" y="76" width="64" height="8" rx="4" fill="#b7ed88"/>
  <g font-family="Arial, Helvetica, sans-serif">
    <text x="80" y="143" fill="#c2d6cc" font-size="25" font-weight="700" letter-spacing="6">FINAL SCORE</text>
    <text x="74" y="274" fill="#f5f3e8" font-size="108" font-weight="900" letter-spacing="4">CELTICS</text>
    <line x1="80" y1="318" x2="1000" y2="318" stroke="#416253" stroke-width="2"/>
    <text x="80" y="403" fill="#b7ed88" font-size="40" font-weight="700" letter-spacing="3">${wonGame ? "BOSTON WINS" : "BOSTON FALLS"}</text>
    <rect x="80" y="480" width="920" height="268" rx="24" fill="#104332" stroke="#46785b" stroke-width="2"/>
    <text x="116" y="548" fill="#f5f3e8" font-size="40" font-weight="700">${bostonName}</text>
    <text x="116" y="693" fill="#b7ed88" font-size="23" font-weight="700" letter-spacing="3">BOSTON</text>
    <text x="948" y="700" text-anchor="end" fill="#f5f3e8" font-size="156" font-weight="900">${bostonCeltics.score}</text>
    <rect x="80" y="790" width="920" height="268" rx="24" fill="#102a22" stroke="#355449" stroke-width="2"/>
    <text x="116" y="858" fill="#f5f3e8" font-size="40" font-weight="700">${opponentName}</text>
    <text x="116" y="1003" fill="#b9c9c0" font-size="23" font-weight="700" letter-spacing="3">OPPONENT</text>
    <text x="948" y="1010" text-anchor="end" fill="#f5f3e8" font-size="156" font-weight="900">${opponent.score}</text>
    <text x="80" y="1173" fill="#f5f3e8" font-size="34">${dateText}</text>
    <line x1="80" y1="1220" x2="1000" y2="1220" stroke="#416253" stroke-width="2"/>
    <text x="80" y="1278" fill="#b9c9c0" font-size="20" letter-spacing="2">SCORE SOURCE: ESPN</text>
    <text x="1000" y="1278" text-anchor="end" fill="#b9c9c0" font-size="20" letter-spacing="2">FAN-MADE DRAFT</text>
  </g>
</svg>`;
};
