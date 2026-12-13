"use client";

import type { ComponentProps } from "react";

import { useMotionPreference } from "@/hooks/use-motion-preference";
import { cn } from "@/lib/utils";

// beUI Agent Progress. The surrounding status line already owns the clock.
const cellDelays = Array.from({ length: 9 }, (_, index) => index * 140);

function LoadingState({ className, ...props }: ComponentProps<"span">) {
  const reduceMotion = useMotionPreference();

  return (
    <span
      {...props}
      aria-hidden="true"
      data-slot="loading-state"
      className={cn("grid size-4 shrink-0 grid-cols-3 grid-rows-3 gap-0.5", className)}
    >
      {cellDelays.map((delay, index) => (
        <span
          key={index}
          className={cn(
            "rounded-[1px] bg-current opacity-60",
            !reduceMotion && "animate-loading-state-pixel motion-reduce:animate-none",
          )}
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

export { LoadingState };
