"use client";

import { useMotionPreference } from "@/hooks/use-motion-preference";
import { cn } from "@/lib/utils";
import "./analyzing-image.css";

function AnalyzingImage({ active = true, className, ...props }: React.ComponentProps<"div"> & { active?: boolean }) {
  const reduce = useMotionPreference();
  const animated = active && !reduce;

  return (
    <div
      role="status"
      aria-label="Analyzing image"
      className={cn("relative isolate shrink-0", className)}
      {...props}
    >
      <div className={cn("absolute inset-0 z-10 overflow-hidden", animated && "image-scan")}>
        <span className="block size-full bg-[var(--loading-ui-analyzing-image-background,var(--background))]">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="size-full"
          >
            <path
              d="M4.27209 20.7279L10.8686 14.1314C11.2646 13.7354 11.4627 13.5373 11.691 13.4632C11.8918 13.3979 12.1082 13.3979 12.309 13.4632C12.5373 13.5373 12.7354 13.7354 13.1314 14.1314L19.6839 20.6839M14 15L16.8686 12.1314C17.2646 11.7354 17.4627 11.5373 17.691 11.4632C17.8918 11.3979 18.1082 11.3979 18.309 11.4632C18.5373 11.5373 18.7354 11.7354 19.1314 12.1314L22 15M10 9C10 10.1046 9.10457 11 8 11C6.89543 11 6 10.1046 6 9C6 7.89543 6.89543 7 8 7C9.10457 7 10 7.89543 10 9ZM6.8 21H17.2C18.8802 21 19.7202 21 20.362 20.673C20.9265 20.3854 21.3854 19.9265 21.673 19.362C22 18.7202 22 17.8802 22 16.2V7.8C22 6.11984 22 5.27976 21.673 4.63803C21.3854 4.07354 20.9265 3.6146 20.362 3.32698C19.7202 3 18.8802 3 17.2 3H6.8C5.11984 3 4.27976 3 3.63803 3.32698C3.07354 3.6146 2.6146 4.07354 2.32698 4.63803C2 5.27976 2 6.11984 2 7.8V16.2C2 17.8802 2 18.7202 2.32698 19.362C2.6146 19.9265 3.07354 20.3854 3.63803 20.673C4.27976 21 5.11984 21 6.8 21Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </div>
      {animated && (
        <>
          <div className="image-scan-line absolute z-10 h-full w-[7%] rounded-full bg-current" />
          <svg
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="absolute inset-0 size-full"
          >
            <path
              d="M6.8 21H17.2C18.8802 21 19.7202 21 20.362 20.673C20.9265 20.3854 21.3854 19.9265 21.673 19.362C22 18.7202 22 17.8802 22 16.2V7.8C22 6.11984 22 5.27976 21.673 4.63803C21.3854 4.07354 20.9265 3.6146 20.362 3.32698C19.7202 3 18.8802 3 17.2 3H6.8C5.11984 3 4.27976 3 3.63803 3.32698C3.07354 3.6146 2.6146 4.07354 2.32698 4.63803C2 5.27976 2 6.11984 2 7.8V16.2C2 17.8802 2 18.7202 2.32698 19.362C2.6146 19.9265 3.07354 20.3854 3.63803 20.673C4.27976 21 5.11984 21 6.8 21Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path fill="currentColor" d="M6 19h1v1h-1ZM7 18h1v1h-1ZM7 19h3v1h-3ZM9 18h1v1h-1ZM14 19h3v1h-3ZM15 18h1v1h-1ZM5 18h2v1h-2ZM5 17h1v1h-1ZM10 19h1v1h-1ZM7 17h1v1h-1ZM11 19h1v1h-1ZM10 18h1v1h-1ZM17 19h1v1h-1ZM15 4h2v1h-2ZM3 9h1v3h-1ZM4 10h1v2h-1ZM6 9h1v1h-1ZM15 5h1v1h-1ZM20 8h1v3h-1ZM19 9h1v1h-1ZM7 13h1v1h-1ZM9 11h1v1h-1ZM16 12h1v2h-1ZM13 14h1v1h-1ZM12 11h1v1h-1ZM10 9h1v1h-1ZM10 15h1v1h-1ZM10 13h1v1h-1ZM15 9h1v1h-1ZM13 10h1v1h-1ZM12 14h1v1h-1ZM5 4h3v1h-3ZM6 5h1v1h-1ZM7 14h1v2h-1ZM6 14h3v1h-3ZM16 8h1v1h-1ZM8 9h1v1h-1ZM20 16h1v1h-1ZM12 12h1v1h-1ZM8 8h1v1h-1ZM14 12h1v1h-1ZM17 16h2v1h-2ZM14 17h1v1h-1ZM11 5h3v1h-3ZM12 4h1v1h-1ZM12 7h1v1h-1ZM7 11h1v1h-1ZM15 15h1v1h-1ZM11 11h1v1h-1ZM13 9h1v1h-1ZM12 15h1v1h-1ZM9 12h2v1h-2ZM19 13h2v1h-2ZM9 6h1v1h-1ZM20 4h1v1h-1ZM19 4h1v1h-1ZM3 15h1v2h-1ZM3 19h1v1h-1Z" />
          </svg>
        </>
      )}
      <span className="sr-only">Analyzing image</span>
    </div>
  );
}

export { AnalyzingImage };
