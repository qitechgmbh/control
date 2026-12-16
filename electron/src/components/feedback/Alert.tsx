import {
  Alert as UIAlert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import React from "react";
import { Icon, IconName, IconNameMap } from "../icons/Icon";
import { cva } from "class-variance-authority";

type Props = {
  title: string;
  children: React.ReactNode;
  variant?: "info" | "warning" | "error" | "success";
  className?: string;
  icon?: IconName;
  action?: React.ReactNode;
  titleMeta?: React.ReactNode;
  role?: "alert" | "status";
};

export function Alert({
  variant = "info",
  title,
  children,
  className,
  icon,
  action,
  titleMeta,
  role,
}: Props) {
  const alertStyle = cva(
    ["p-4", "flex", "flex-col", "gap-2", "justify-center"],
    {
      variants: {
        variant: {
          info: "border-blue-300 bg-blue-50",
          warning: "border-amber-300 bg-amber-50",
          error: "border-red-300 bg-red-50",
          success: "border-green-300 bg-green-50",
        },
      },
    },
  );

  const iconStyle = cva(["size-4!", "shrink-0"], {
    variants: {
      variant: {
        info: "text-blue-500",
        warning: "text-amber-500",
        error: "text-red-500",
        success: "text-green-600",
      },
    },
  });

  const headerStyle = cva(["flex", "flex-row", "gap-2", "items-center"], {
    variants: {
      variant: {
        info: "text-blue-500",
        warning: "text-amber-500",
        error: "text-red-500",
        success: "text-green-600",
      },
    },
  });

  const icons: IconNameMap = {
    info: "lu:Info",
    warning: "lu:CircleAlert",
    error: "lu:TriangleAlert",
    success: "lu:CircleCheck",
  };

  const _icon = icon || icons[variant];
  const resolvedRole = role ?? (variant === "success" ? "status" : "alert");

  if (action) {
    return (
      <UIAlert
        role={resolvedRole}
        className={cn(
          alertStyle({ variant }),
          "flex-row flex-wrap items-center justify-between gap-4",
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <AlertTitle
            className={cn(
              headerStyle({ variant }),
              "line-clamp-none flex! flex-wrap",
            )}
          >
            <Icon name={_icon} className={iconStyle({ variant })} />
            <span>{title}</span>
            {titleMeta}
          </AlertTitle>
          <AlertDescription>{children}</AlertDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      </UIAlert>
    );
  }

  return (
    <UIAlert role={resolvedRole} className={alertStyle({ variant, className })}>
      <AlertTitle
        className={cn(
          headerStyle({ variant }),
          "line-clamp-none flex! flex-wrap",
        )}
      >
        <Icon name={_icon} className={iconStyle({ variant })} />
        <span>{title}</span>
        {titleMeta}
      </AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </UIAlert>
  );
}
