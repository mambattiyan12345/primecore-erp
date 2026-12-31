"use client";

import React, { useMemo } from "react";
import { encodeQrMatrix } from "@/lib/ui/qr-svg";
import { cn } from "@/lib/utils";

interface QrMatrixSvgProps {
  value: string;
  label?: string;
  className?: string;
}

/**
 * Renders a camera-scannable ISO/IEC 18004 QR Code SVG using pure declarative React elements
 * (zero raw HTML injection, works offline across Light & Dark themes).
 */
export function QrMatrixSvg({
  value,
  label = "Scannable ISO/IEC 18004 QR Code",
  className,
}: QrMatrixSvgProps) {
  const qr = useMemo(() => encodeQrMatrix(value || "https://primecore.erp"), [value]);
  const quiet = 4;
  const total = qr.size + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      className={cn(
        "h-36 w-36 shrink-0 rounded-md border border-border bg-white",
        className
      )}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
    >
      <rect x={0} y={0} width={total} height={total} fill="#FFFFFF" />
      {qr.modules.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={c + quiet}
              y={r + quiet}
              width={1}
              height={1}
              fill="#09090B"
            />
          ) : null
        )
      )}
    </svg>
  );
}
