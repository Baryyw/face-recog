import { supabase } from "./supabase";

export type StoredUser = {
  username: string;
  descriptor: number[];
  createdAt: string;
};

type UserRow = {
  username: string;
  descriptor: number[];
  created_at: string;
};

function rowToUser(row: UserRow): StoredUser {
  return {
    username: row.username,
    descriptor: row.descriptor,
    createdAt: row.created_at,
  };
}

export async function findUserByUsername(username: string): Promise<StoredUser | null> {
  const { data, error } = await supabase
    .from("users")
    .select("username, descriptor, created_at")
    .eq("username", username)
    .maybeSingle();

  if (error) {
    console.error("findUserByUsername error:", error);
    throw new Error("Gagal mengambil data user dari database");
  }

  return data ? rowToUser(data as UserRow) : null;
}

export async function saveUser(user: StoredUser): Promise<void> {
  const { error } = await supabase.from("users").insert({
    username: user.username,
    descriptor: user.descriptor,
    created_at: user.createdAt,
  });

  if (error) {
    console.error("saveUser error:", error);
    // Kalau username sudah ada, Postgres akan menolak lewat unique constraint
    if (error.code === "23505") {
      throw new Error("Username sudah terdaftar");
    }
    throw new Error("Gagal menyimpan user ke database");
  }
}

export async function getAllUsers(): Promise<StoredUser[]> {
  const { data, error } = await supabase.from("users").select("username, descriptor, created_at");

  if (error) {
    console.error("getAllUsers error:", error);
    throw new Error("Gagal mengambil daftar user dari database");
  }

  return (data as UserRow[] | null)?.map(rowToUser) ?? [];
}

export function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}