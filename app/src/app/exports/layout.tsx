import type {ReactNode} from "react";
import {ExportSelectionProvider} from "@/components/export/ExportSelection";

export default function ExportsLayout({children}: {children: ReactNode}) {
  return <ExportSelectionProvider>{children}</ExportSelectionProvider>;
}
