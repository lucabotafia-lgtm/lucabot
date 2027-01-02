import { Compromisos } from "@/components/Compromisos";
import { PageTitle } from "@/components/ui";

export default function Page() {
  return (
    <div className="fade-up">
      <PageTitle>Compromisos</PageTitle>
      <Compromisos />
    </div>
  );
}
