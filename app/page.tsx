import { connection } from "next/server";
import { Workspace } from "@/components/workspace";
import { listLeads } from "@/lib/leads";

export default async function Page() {
  await connection();
  return <Workspace leads={await listLeads()} />;
}
