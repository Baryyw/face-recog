// Fungsi bantu untuk deteksi liveness berbasis landmark wajah (68 titik dari face-api.js).
// Semua threshold di sini adalah heuristik sederhana — cocok untuk demo/prototype,
// bukan tingkat keamanan produksi (lihat catatan di README).

export type Point = { x: number; y: number };

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Eye Aspect Ratio — turun tajam saat mata berkedip/menutup. */
export function eyeAspectRatio(eye: Point[]): number {
  // eye = 6 titik sesuai urutan dlib: [p1..p6]
  const vertical1 = dist(eye[1], eye[5]);
  const vertical2 = dist(eye[2], eye[4]);
  const horizontal = dist(eye[0], eye[3]);
  if (horizontal === 0) return 0;
  return (vertical1 + vertical2) / (2 * horizontal);
}

/** Rasio lebar mulut terhadap jarak antar-mata — naik saat senyum/mulut melebar. */
export function mouthWidthToEyeDistanceRatio(mouth: Point[], leftEye: Point[], rightEye: Point[]): number {
  const mouthWidth = dist(mouth[0], mouth[6]); // sudut kiri-kanan mulut (outer)
  const leftEyeCenter = centroid(leftEye);
  const rightEyeCenter = centroid(rightEye);
  const eyeDistance = dist(leftEyeCenter, rightEyeCenter);
  if (eyeDistance === 0) return 0;
  return mouthWidth / eyeDistance;
}

/** Offset posisi hidung relatif terhadap lebar wajah (0 = tengah, mendekati ±0.5 = menoleh). */
export function noseOffsetRatio(nose: Point[], jaw: Point[]): number {
  const noseTip = nose[3]; // titik ujung hidung pada indeks landmark nose (approx tip)
  const jawXs = jaw.map((p) => p.x);
  const faceMinX = Math.min(...jawXs);
  const faceMaxX = Math.max(...jawXs);
  const faceWidth = faceMaxX - faceMinX;
  if (faceWidth === 0) return 0;
  const faceCenterX = (faceMinX + faceMaxX) / 2;
  return (noseTip.x - faceCenterX) / faceWidth;
}

function centroid(points: Point[]): Point {
  const x = points.reduce((s, p) => s + p.x, 0) / points.length;
  const y = points.reduce((s, p) => s + p.y, 0) / points.length;
  return { x, y };
}

export type Baseline = {
  ear: number;
  mouthRatio: number;
  noseOffset: number;
};

export type ChallengeType = "BLINK" | "SMILE" | "HEAD_TURN";

export const ALL_CHALLENGES: ChallengeType[] = ["BLINK", "SMILE", "HEAD_TURN"];

export const CHALLENGE_LABEL: Record<ChallengeType, string> = {
  BLINK: "Kedipkan mata Anda",
  SMILE: "Tersenyumlah",
  HEAD_TURN: "Putar kepala sedikit ke kiri atau kanan",
};

/** Mengecek apakah frame saat ini memenuhi tantangan liveness dibanding baseline. */
export function checkChallenge(
  type: ChallengeType,
  current: { ear: number; mouthRatio: number; noseOffset: number },
  baseline: Baseline
): boolean {
  switch (type) {
    case "BLINK":
      // EAR turun signifikan dari baseline saat mata menutup
      return current.ear < baseline.ear * 0.6;
    case "SMILE":
      // Mulut melebar signifikan relatif jarak mata
      return current.mouthRatio > baseline.mouthRatio * 1.15;
    case "HEAD_TURN":
      // Hidung bergeser signifikan dari posisi tengah baseline (arah manapun)
      return Math.abs(current.noseOffset - baseline.noseOffset) > 0.09;
    default:
      return false;
  }
}
