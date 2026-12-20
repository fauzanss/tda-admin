import type { Prisma } from "@/generated/prisma/client";

export type SphListItem = {
  id: string;
  documentNumber: string | null;
  recipientCompany: string | null;
  issueDate: Date;
  updatedAt: Date;
  status: "DRAFT" | "FINAL";
  offerKind: "PROCUREMENT" | "SERVICE";
  totalBeforeTax: number;
};

export const sphListSelect = {
  id: true,
  documentNumber: true,
  recipientCompany: true,
  issueDate: true,
  updatedAt: true,
  status: true,
  offerKind: true,
  items: { select: { quantity: true, unitPrice: true } },
} satisfies Prisma.SphSelect;

type SphListRow = Prisma.SphGetPayload<{ select: typeof sphListSelect }>;

export function toSphListItem({ items, ...row }: SphListRow): SphListItem {
  return {
    ...row,
    totalBeforeTax: items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unitPrice),
      0,
    ),
  };
}
