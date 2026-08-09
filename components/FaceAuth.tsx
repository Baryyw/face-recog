"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALL_CHALLENGES,
  CHALLENGE_LABEL,
  ChallengeType,
  Baseline,
  checkChallenge,
  eyeAspectRatio,
  mouthWidthToEyeDistanceRatio,
  noseOffsetRatio,
} from "@/lib/liveness";
import styles from "./FaceAuth.module.css";

type Mode = "login" | "register";
type Stage =
  | "loading-models"
  | "needs-permission"
  | "requesting-permission"
  | "idle"
  | "calibrating"
  | "challenge"
  | "verifying"
  | "done";
type CameraPermission = "unknown" | "granted" | "denied";
type VisualState = "muted" | "warn" | "idle" | "active" | "success" | "error";

const CHALLENGE_COUNT = 2;
const CHALLENGE_TIMEOUT_MS = 7000;
const CALIBRATION_FRAMES = 20;

export default function FaceAuth() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const faceapiRef = useRef<any>(null);
  const rafRef = useRef<number | null>(null);

  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [stage, setStage] = useState<Stage>("loading-models");
  const [statusText, setStatusText] = useState("Memuat model...");
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [cameraPermission, setCameraPermission] = useState<CameraPermission>("unknown");
  const [cameraActive, setCameraActive] = useState(false);
  const [challengeProgress, setChallengeProgress] = useState<{ current: number; total: number } | null>(null);

  // Dibaca di dalam finishAndCapture supaya tidak kena stale closure dari
  // rantai runChallenge -> step (yang hanya dibuat ulang saat detectOnce/
  // stopCamera berubah, bukan saat mode/username berubah).
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const usernameRef = useRef(username);
  useEffect(() => {
    usernameRef.current = username;
  }, [username]);

  const baselineRef = useRef<Baseline | null>(null);
  const calibrationSamplesRef = useRef<{ ear: number; mouthRatio: number; noseOffset: number }[]>([]);
  const challengeQueueRef = useRef<ChallengeType[]>([]);
  const challengeIndexRef = useRef(0);
  const challengeStartRef = useRef<number>(0);

  // 1. Load model face-api.js sekali saat komponen mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const faceapi = await import("face-api.js");
      faceapiRef.current = faceapi;
      const MODEL_URL = "/models";
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      ]);
      if (cancelled) return;

      // Cek status izin kamera yang sudah ada (jika browser mendukung Permissions API)
      // tanpa memicu prompt, supaya kita tahu perlu minta izin atau tidak.
      try {
        const status = await navigator.permissions?.query({ name: "camera" as PermissionName });
        if (cancelled) return;
        if (status?.state === "granted") {
          setCameraPermission("granted");
          setStage("idle");
          setStatusText("Kamera sudah diizinkan. Klik mulai untuk lanjut.");
        } else if (status?.state === "denied") {
          setCameraPermission("denied");
          setStage("needs-permission");
          setStatusText("Akses kamera diblokir. Izinkan lewat pengaturan browser.");
        } else {
          setStage("needs-permission");
          setStatusText("Izinkan akses kamera untuk melanjutkan.");
        }
      } catch {
        // Permissions API untuk kamera tidak didukung di browser ini
        if (!cancelled) {
          setStage("needs-permission");
          setStatusText("Izinkan akses kamera untuk melanjutkan.");
        }
      }
    })().catch((err) => {
      console.error(err);
      setMessage({ type: "error", text: "Gagal memuat model face-api.js" });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      setCameraActive(true);
      return; // kamera sudah aktif dari permintaan izin sebelumnya
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 360 } });
    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    }
    setCameraActive(true);
  }, []);

  const requestCameraPermission = useCallback(async () => {
    if (stage !== "needs-permission") return; // cegah klik ganda
    setMessage(null);
    setStage("requesting-permission");
    setStatusText("Meminta izin kamera...");
    try {
      await startCamera();
      setCameraPermission("granted");
      setStage("idle");
      setStatusText("Kamera aktif. Klik mulai untuk lanjut.");
    } catch (err) {
      console.error(err);
      setCameraPermission("denied");
      setStage("needs-permission");
      setMessage({
        type: "error",
        text: "Izin kamera ditolak atau tidak tersedia. Aktifkan akses kamera di pengaturan browser lalu coba lagi.",
      });
    }
  }, [startCamera, stage]);

  const detectOnce = useCallback(async () => {
    const faceapi = faceapiRef.current;
    if (!faceapi || !videoRef.current) return null;
    return faceapi
      .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions())
      .withFaceLandmarks();
  }, []);

  const extractMetrics = (landmarks: any) => {
    const leftEye = landmarks.getLeftEye();
    const rightEye = landmarks.getRightEye();
    const mouth = landmarks.getMouth();
    const nose = landmarks.getNose();
    const jaw = landmarks.getJawOutline();
    return {
      ear: (eyeAspectRatio(leftEye) + eyeAspectRatio(rightEye)) / 2,
      mouthRatio: mouthWidthToEyeDistanceRatio(mouth, leftEye, rightEye),
      noseOffset: noseOffsetRatio(nose, jaw),
    };
  };

  const runChallenge = useCallback(
    (type: ChallengeType) => {
      setStatusText(CHALLENGE_LABEL[type]);
      setChallengeProgress({ current: challengeIndexRef.current + 1, total: challengeQueueRef.current.length });
      challengeStartRef.current = Date.now();

      const step = async () => {
        const elapsed = Date.now() - challengeStartRef.current;
        if (elapsed > CHALLENGE_TIMEOUT_MS) {
          setMessage({ type: "error", text: "Waktu habis, coba lagi." });
          setChallengeProgress(null);
          setStage("idle");
          stopCamera();
          return;
        }
        const result = await detectOnce();
        if (result && baselineRef.current) {
          const current = extractMetrics(result.landmarks);
          if (checkChallenge(type, current, baselineRef.current)) {
            const nextIndex = challengeIndexRef.current + 1;
            if (nextIndex >= challengeQueueRef.current.length) {
              finishAndCapture();
            } else {
              challengeIndexRef.current = nextIndex;
              runChallenge(challengeQueueRef.current[nextIndex]);
            }
            return;
          }
        }
        rafRef.current = requestAnimationFrame(step);
      };
      step();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detectOnce, stopCamera]
  );

  const startChallenges = useCallback(() => {
    const shuffled = [...ALL_CHALLENGES].sort(() => Math.random() - 0.5);
    challengeQueueRef.current = shuffled.slice(0, CHALLENGE_COUNT);
    challengeIndexRef.current = 0;
    setStage("challenge");
    runChallenge(challengeQueueRef.current[0]);
  }, [runChallenge]);

  const runCalibrationLoop = useCallback(() => {
    const step = async () => {
      const result = await detectOnce();
      if (result) {
        calibrationSamplesRef.current.push(extractMetrics(result.landmarks));
      }
      if (calibrationSamplesRef.current.length < CALIBRATION_FRAMES) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        const samples = calibrationSamplesRef.current;
        const avg = (key: "ear" | "mouthRatio" | "noseOffset") =>
          samples.reduce((s, x) => s + x[key], 0) / samples.length;
        baselineRef.current = { ear: avg("ear"), mouthRatio: avg("mouthRatio"), noseOffset: avg("noseOffset") };
        startChallenges();
      }
    };
    step();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detectOnce, startChallenges]);

  const finishAndCapture = useCallback(async () => {
    setStage("verifying");
    setStatusText("Liveness terverifikasi. Mengambil data wajah...");
    setChallengeProgress(null);
    const faceapi = faceapiRef.current;
    if (!faceapi || !videoRef.current) {
      setMessage({ type: "error", text: "Terjadi kesalahan internal, coba lagi." });
      setStage("idle");
      stopCamera();
      return;
    }

    const result = await faceapi
      .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions())
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!result) {
      setMessage({ type: "error", text: "Wajah tidak terdeteksi saat capture, coba lagi." });
      setStage("idle");
      stopCamera();
      return;
    }

    const descriptor = Array.from(result.descriptor as Float32Array);

    // Ambil dari ref, bukan dari variabel state `mode`/`username` di scope
    // luar — closure ini bisa jadi "beku" pada versi lama kalau dipanggil
    // lewat rantai runChallenge/step yang sudah lama tidak dibuat ulang.
    const currentMode = modeRef.current;
    const currentUsername = usernameRef.current;

    try {
      if (currentMode === "register") {
        const trimmedUsername = currentUsername.trim();
        const res = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: trimmedUsername, descriptor, livenessVerified: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Registrasi gagal");
        setMessage({ type: "success", text: `Berhasil daftar sebagai "${trimmedUsername}"` });
        setUsername(""); // hindari re-submit username lama saat daftar berikutnya
      } else {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ descriptor, livenessVerified: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Login gagal");
        setMessage({ type: "success", text: `Login berhasil sebagai "${data.username}"` });
      }
      setStage("done");
    } catch (err: any) {
      setMessage({ type: "error", text: err.message || "Terjadi kesalahan" });
      setStage("idle");
    } finally {
      stopCamera();
    }
  }, [stopCamera]);

  const beginFlow = useCallback(async () => {
    if (stage !== "idle") return; // cegah klik ganda / mulai dobel
    if (cameraPermission !== "granted") {
      setStage("needs-permission");
      setMessage({ type: "error", text: "Izinkan akses kamera terlebih dahulu." });
      return;
    }
    if (mode === "register" && username.trim().length < 3) {
      setMessage({ type: "error", text: "Isi username minimal 3 karakter dulu" });
      return;
    }
    setMessage(null);
    try {
      await startCamera();
    } catch (err) {
      console.error(err);
      setCameraPermission("denied");
      setStage("needs-permission");
      setMessage({ type: "error", text: "Tidak bisa mengakses kamera. Izinkan akses kamera di browser." });
      return;
    }
    setStage("calibrating");
    setStatusText("Posisikan wajah di tengah, tetap natural...");
    setChallengeProgress(null);
    calibrationSamplesRef.current = [];
    runCalibrationLoop();
  }, [mode, username, startCamera, runCalibrationLoop, cameraPermission, stage]);

  const reset = useCallback(() => {
    setMessage(null);
    setChallengeProgress(null);
    setStage(cameraPermission === "granted" ? "idle" : "needs-permission");
    setStatusText(
      cameraPermission === "granted" ? "Kamera aktif. Klik mulai untuk lanjut." : "Izinkan akses kamera untuk melanjutkan."
    );
  }, [cameraPermission]);

  const switchMode = useCallback(
    (next: Mode) => {
      if (isBusyStage(stage)) return; // tombol memang disabled saat busy, ini jaga-jaga tambahan
      setMode(next);
      reset();
    },
    [stage, reset]
  );

  const isBusy = isBusyStage(stage);

  const visualState: VisualState =
    message?.type === "error"
      ? "error"
      : stage === "done"
        ? "success"
        : stage === "needs-permission" || stage === "requesting-permission"
          ? "warn"
          : stage === "calibrating" || stage === "challenge" || stage === "verifying"
            ? "active"
            : stage === "loading-models"
              ? "muted"
              : "idle";

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.eyebrow}>Akses Biometrik</div>
        <h1 className={styles.title}>Face Login</h1>
        <p className={styles.subtitle}>Verifikasi wajah dengan pemeriksaan liveness</p>

        <div className={styles.segmented} role="tablist" aria-label="Mode">
          <div className={styles.segmentedIndicator} data-mode={mode} />
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={styles.segmentedBtn}
            onClick={() => switchMode("login")}
            disabled={isBusy}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={styles.segmentedBtn}
            onClick={() => switchMode("register")}
            disabled={isBusy}
          >
            Daftar
          </button>
        </div>
        {mode === "register" && (
          <div className={styles.fieldWrap} data-visible={mode === "register"}>
            <input
              type="text"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={isBusy}
              className={styles.input}
            />
          </div>
        )
        }

        <div className={styles.viewfinder} data-state={visualState}>
          <video ref={videoRef} muted playsInline className={styles.video} data-active={cameraActive} />

          {!cameraActive && (
            <div className={styles.cameraOff}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M3 3l18 18M9 7h4l1.5 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H8m-3-3V9a2 2 0 0 1 2-2h.5M12 17a4 4 0 0 0 3.9-3.1"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Kamera nonaktif</span>
            </div>
          )}

          <span className={`${styles.corner} ${styles.cornerTl}`} />
          <span className={`${styles.corner} ${styles.cornerTr}`} />
          <span className={`${styles.corner} ${styles.cornerBl}`} />
          <span className={`${styles.corner} ${styles.cornerBr}`} />
          {visualState === "active" && <div className={styles.scanLine} />}

          {challengeProgress && (
            <div className={styles.progressDots} aria-label={`Tantangan ${challengeProgress.current} dari ${challengeProgress.total}`}>
              {Array.from({ length: challengeProgress.total }).map((_, i) => (
                <span key={i} className={i < challengeProgress.current ? styles.dotActive : styles.dot} />
              ))}
            </div>
          )}
        </div>

        <div className={styles.statusRow} data-state={visualState}>
          <span className={styles.statusDot} />
          <span className={styles.statusText}>{statusText}</span>
          {challengeProgress && (
            <span className={styles.statusCount}>
              {challengeProgress.current}/{challengeProgress.total}
            </span>
          )}
        </div>

        {stage === "needs-permission" && (
          <button className={styles.primaryBtn} data-tone="warn" onClick={requestCameraPermission}>
            Izinkan Akses Kamera
          </button>
        )}
        {stage === "requesting-permission" && (
          <button className={styles.primaryBtn} disabled>
            <span className={styles.spinner} /> Meminta izin kamera...
          </button>
        )}
        {stage === "idle" && (
          <button className={styles.primaryBtn} onClick={beginFlow}>
            {mode === "register" ? "Mulai Pendaftaran" : "Mulai Login"}
          </button>
        )}
        {stage === "loading-models" && (
          <button className={styles.primaryBtn} disabled>
            <span className={styles.spinner} /> Memuat model...
          </button>
        )}
        {isBusy && (
          <button className={styles.primaryBtn} disabled>
            <span className={styles.spinner} /> Memproses...
          </button>
        )}
        {stage === "done" && (
          <button className={styles.primaryBtn} onClick={reset}>
            Ulangi
          </button>
        )}

        {message && (
          <div className={styles.message} data-type={message.type} role="status">
            <span className={styles.messageIcon} aria-hidden="true">
              {message.type === "success" ? "✓" : message.type === "error" ? "!" : "i"}
            </span>
            {message.text}
          </div>
        )}
      </div>
    </div>
  );
}

function isBusyStage(stage: Stage) {
  return stage === "calibrating" || stage === "challenge" || stage === "verifying";
}