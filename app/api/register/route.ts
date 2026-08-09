import { NextRequest, NextResponse } from "next/server";
import { findUserByUsername, saveUser } from "@/lib/db";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { username, descriptor, livenessVerified } = body as {
    username?: string;
    descriptor?: number[];
    livenessVerified?: boolean;
  };

  if (!username || typeof username !== "string" || username.trim().length < 3) {
    return NextResponse.json({ error: "Username minimal 3 karakter" }, { status: 400 });
  }

  if (!Array.isArray(descriptor) || descriptor.length !== 128) {
    return NextResponse.json({ error: "Descriptor wajah tidak valid" }, { status: 400 });
  }

  // Liveness harus sudah diverifikasi di sisi client sebelum sampai sini.
  // Di sistem produksi, verifikasi ulang di server (mis. dengan menyimpan
  // beberapa frame dan menganalisisnya di backend) sangat disarankan.
  if (!livenessVerified) {
    return NextResponse.json({ error: "Liveness belum terverifikasi" }, { status: 400 });
  }

  try {
    const existing = await findUserByUsername(username.trim());
    if (existing) {
      return NextResponse.json({ error: "Username sudah terdaftar" }, { status: 409 });
    }

    await saveUser({
      username: username.trim(),
      descriptor,
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("register error:", err);
    const msg = err?.message === "Username sudah terdaftar" ? err.message : "Terjadi kesalahan pada server";
    const status = msg === "Username sudah terdaftar" ? 409 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}