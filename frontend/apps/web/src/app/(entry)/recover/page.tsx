import type { Metadata } from "next";

import { Recover } from "@/features/recover/recover";
import { AuthFrame } from "@/features/sign-in/auth-frame";

export const metadata: Metadata = { title: "Recover your account" };

export default function RecoverPage() {
  return (
    <AuthFrame tab="reset">
      <Recover />
    </AuthFrame>
  );
}
