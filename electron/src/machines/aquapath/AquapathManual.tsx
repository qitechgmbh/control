import { Page } from "@/components/layout/Page";
import { PdfManual } from "@/components/manual/PdfManual";
import React from "react";

export function AquapathManualPage() {
  return (
    <Page>
      <PdfManual machine="aquapath" />
    </Page>
  );
}
