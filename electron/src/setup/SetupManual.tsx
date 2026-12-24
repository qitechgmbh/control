import { Page } from "@/components/layout/Page";
import { PdfManual } from "@/components/manual/PdfManual";
import React from "react";

export function SetupManualPage() {
  return (
    <Page>
      <PdfManual machine="setup" />
    </Page>
  );
}
