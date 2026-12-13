import { ErrorState } from "@/components/ui/states";

export default function PlayerNotFound() {
  return <ErrorState title="Player not found" detail="That player is not stored." />;
}
