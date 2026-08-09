import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    "Env var Supabase belum diset. Pastikan NEXT_PUBLIC_SUPABASE_URL dan " +
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ada di .env.local"
  );
}

// Dipakai dari API route (server), jadi tidak perlu persist session di browser.
export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});
