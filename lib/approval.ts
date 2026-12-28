export type Approval = "aguarda" | "aprovado" | "recusado";

export const APPROVALS: Approval[] = ["aguarda", "aprovado", "recusado"];

export const APPROVAL_LABEL: Record<Approval, string> = {
  aguarda: "Por aprovar",
  aprovado: "Aprovado",
  recusado: "Não aprovado",
};

export const APPROVAL_COLOR: Record<Approval, {
  name: "amarelo" | "verde" | "vermelho";
  hex: string;
  activeButton: string;
  inactiveButton: string;
  cardClass: string;
}> = {
  aguarda: {
    name: "amarelo",
    hex: "#f5a524",
    activeButton: "border-[#d99000] border-b-[5px] border-b-[#f5a524] bg-[#fef3c7] text-[#78350f] underline decoration-[#d97706] decoration-[3px] underline-offset-4 ring-2 ring-[#f5a524]/70 shadow-sm",
    inactiveButton: "border-[#e5c378] border-b-2 border-b-[#f5a524] bg-white text-[#8a5a00] hover:bg-[#fffbeb]",
    cardClass: "oq-approval-aguarda",
  },
  aprovado: {
    name: "verde",
    hex: "#1f9d55",
    activeButton: "border-[#167d42] border-b-[5px] border-b-[#1f9d55] bg-[#dcfce7] text-[#14532d] underline decoration-[#1f9d55] decoration-[3px] underline-offset-4 ring-2 ring-[#1f9d55]/70 shadow-sm",
    inactiveButton: "border-[#9ad9b4] border-b-2 border-b-[#1f9d55] bg-white text-[#167d42] hover:bg-[#f0fdf4]",
    cardClass: "oq-approval-aprovado",
  },
  recusado: {
    name: "vermelho",
    hex: "#d64545",
    activeButton: "border-[#b91c1c] border-b-[5px] border-b-[#d64545] bg-[#fee2e2] text-[#7f1d1d] underline decoration-[#d64545] decoration-[3px] underline-offset-4 ring-2 ring-[#d64545]/70 shadow-sm",
    inactiveButton: "border-[#f3a8a8] border-b-2 border-b-[#d64545] bg-white text-[#b91c1c] hover:bg-[#fef2f2]",
    cardClass: "oq-approval-recusado",
  },
};

export function normalizeApproval(value: string | undefined | null, status?: string): Approval {
  if (value === "aguarda" || value === "aprovado" || value === "recusado") return value;
  if (!status || status === "aberta") return "aguarda";
  return "aprovado";
}
