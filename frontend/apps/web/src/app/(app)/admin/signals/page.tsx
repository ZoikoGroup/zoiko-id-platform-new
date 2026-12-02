import { redirect } from "next/navigation";

export default function Page() {
  redirect("/admin/evidence?tab=incidents");
}
