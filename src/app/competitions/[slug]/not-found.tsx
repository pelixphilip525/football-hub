import { ErrorState } from "@/components/ui/states";

export default function CompetitionNotFound() {
  return <ErrorState title="Competition not found" detail="That competition is not stored." />;
}
