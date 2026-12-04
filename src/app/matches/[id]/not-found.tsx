import { ErrorState } from "@/components/ui/states";

export default function MatchNotFound() {
  return <ErrorState title="Match not found" detail="That match is not in the stored record." />;
}
