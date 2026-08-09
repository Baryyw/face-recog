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
      if (!cancelled) {
        // Cek status izin kamera yang sudah ada (jika browser mendukung Permissions API)
        // tanpa memicu prompt, supaya kita tahu perlu minta izin atau tidak.
        try {
          const status = await navigator.permissions?.query({
            name: "camera" as PermissionName,
          });
          if (!cancelled && status?.state === "granted") {
            setCameraPermission("granted");
            setStage("idle");
            setStatusText("Kamera sudah diizinkan. Klik mulai untuk lanjut.");
          } else if (!cancelled && status?.state === "denied") {
            setCameraPermission("denied");
            setStage("needs-permission");
            setStatusText("Akses kamera diblokir. Izinkan lewat pengaturan browser.");
          } else if (!cancelled) {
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
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startCamera = useCallback(async () => {
    if (streamRef.current) return; // kamera sudah aktif dari permintaan izin sebelumnya
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 360 } });
    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    }
  }, []);

  const requestCameraPermission = useCallback(async () => {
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
  }, [startCamera]);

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
      challengeStartRef.current = Date.now();
      const CHALLENGE_TIMEOUT_MS = 7000;

      const step = async () => {
        const elapsed = Date.now() - challengeStartRef.current;
        if (elapsed > CHALLENGE_TIMEOUT_MS) {
          setMessage({ type: "error", text: "Waktu habis, coba lagi." });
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
    challengeQueueRef.current = shuffled.slice(0, 2);
    challengeIndexRef.current = 0;
    setStage("challenge");
    runChallenge(challengeQueueRef.current[0]);
  }, [runChallenge]);

  const runCalibrationLoop = useCallback(() => {
    const CALIBRATION_FRAMES = 20;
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
    const faceapi = faceapiRef.current;
    if (!faceapi || !videoRef.current) return;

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

    try {
      if (mode === "register") {
        const res = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: username.trim(), descriptor, livenessVerified: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Registrasi gagal");
        setMessage({ type: "success", text: `Berhasil daftar sebagai "${username.trim()}"` });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, username, stopCamera]);

  const beginFlow = useCallback(async () => {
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
    calibrationSamplesRef.current = [];
    runCalibrationLoop();
  }, [mode, username, startCamera, runCalibrationLoop, cameraPermission]);

  const reset = useCallback(() => {
    setMessage(null);
    setStage(cameraPermission === "granted" ? "idle" : "needs-permission");
    setStatusText(
      cameraPermission === "granted" ? "Kamera aktif. Klik mulai untuk lanjut." : "Izinkan akses kamera untuk melanjutkan."
    );
  }, [cameraPermission]);

  const isBusy = stage === "calibrating" || stage === "challenge" || stage === "verifying";

  return (
    <div className="card">
      <h1>Face Login</h1>
      <p className="subtitle">Login dengan pengenalan wajah + liveness detection</p>

      <div className="mode-toggle">
        <button
          className={mode === "login" ? "active" : ""}
          onClick={() => {
            setMode("login");
            reset();
          }}
          disabled={isBusy}
        >
          Login
        </button>
        <button
          className={mode === "register" ? "active" : ""}
          onClick={() => {
            setMode("register");
            reset();
          }}
          disabled={isBusy}
        >
          Daftar
        </button>
      </div>

      {mode === "register" && (
        <input
          type="text"
          placeholder="Username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          disabled={isBusy}
        />
      )}

      <div className="video-wrap">
        <video ref={videoRef} muted playsInline />
        <div className="status-badge">{statusText}</div>
      </div>

      {stage === "needs-permission" && (
        <button className="primary" onClick={requestCameraPermission}>
          Izinkan Akses Kamera
        </button>
      )}
      {stage === "requesting-permission" && (
        <button className="primary" disabled>
          Meminta izin kamera...
        </button>
      )}
      {stage === "idle" && (
        <button className="primary" onClick={beginFlow}>
          {mode === "register" ? "Mulai Pendaftaran" : "Mulai Login"}
        </button>
      )}
      {stage === "loading-models" && (
        <button className="primary" disabled>
          Memuat model...
        </button>
      )}
      {isBusy && (
        <button className="primary" disabled>
          Memproses...
        </button>
      )}
      {stage === "done" && (
        <button className="primary" onClick={reset}>
          Ulangi
        </button>
      )}

      {message && <div className={`message ${message.type}`}>{message.text}</div>}
    </div>
  );
}