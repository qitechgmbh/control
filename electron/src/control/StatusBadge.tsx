import { Icon, IconName } from "@/components/icons/Icon";
import { Badge } from "@/components/ui/badge";
import { cva } from "class-variance-authority";
import React from "react";

type Props = {
  variant: "error" | "warning" | "success";
  children: React.ReactNode;
};

export function StatusBadge({ variant, children }: Props) {
  const badgeStyle = cva(["text-md", "max-w-full", "whitespace-normal"], {
    variants: {
      variant: {
        error: "bg-red-500",
        warning: "bg-amber-600",
        success: "bg-green-600",
      },
    },
  });
  const icon: IconName =
    variant === "success" ? "lu:Check" : "lu:TriangleAlert";
  return (
    <Badge
      className={badgeStyle({
        variant,
      })}
    >
      <Icon name={icon} className="size-6 shrink-0" />
      {children}
    </Badge>
  );
}
