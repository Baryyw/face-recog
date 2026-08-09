import { NextRequest, NextResponse } from "next/server";
import { getAllUsers, euclideanDistance } from "@/lib/db";

// Threshold umum untuk face-api.js: jarak < 0.6 biasanya dianggap orang yang sama.
// Semakin kecil threshold, semakin ketat (lebih sedikit false-accept, tapi lebih banyak false-reject).
const MATCH_THRESHOLD = 0.55;

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { descriptor, livenessVerified } = body as {
    descriptor?: number[];
    livenessVerified?: boolean;
  };

  if (!Array.isArray(descriptor) || descriptor.length !== 128) {
    return NextResponse.json({ error: "Descriptor wajah tidak valid" }, { status: 400 });
  }

  if (!livenessVerified) {
    return NextResponse.json({ error: "Liveness belum terverifikasi" }, { status: 400 });
  }

  try {
    const users = await getAllUsers();
    if (users.length === 0) {
      return NextResponse.json({ error: "Belum ada user terdaftar" }, { status: 404 });
    }

    let best: { username: string; distance: number } | null = null;
    for (const user of users) {
      const distance = euclideanDistance(descriptor, user.descriptor);
      if (!best || distance < best.distance) {
        best = { username: user.username, distance };
      }
    }

    if (!best || best.distance > MATCH_THRESHOLD) {
      return NextResponse.json({ error: "Wajah tidak dikenali" }, { status: 401 });
    }

    const res = NextResponse.json({ success: true, username: best.username });
    // Sesi sederhana berbasis cookie httpOnly. Untuk produksi, gunakan token
    // bertanda tangan (JWT) atau session store yang layak, bukan cookie polos.
    res.cookies.set("session_user", best.username, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24, // 1 hari
    });

    return res;
  } catch (err) {
    console.error("login error:", err);
    return NextResponse.json({ error: "Terjadi kesalahan pada server" }, { status: 500 });
  }
}