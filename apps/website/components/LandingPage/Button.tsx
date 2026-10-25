import { cn } from "@/lib/utils";

type ButtonProps = {
  children: React.ReactNode;
  variant?: "primary" | "secondary";
  className?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
};

export function Button({
  children,
  variant = "primary",
  className,
  onClick,
  ...props
}: ButtonProps) {
  const baseClasses =
    "px-6 py-3 rounded-lg font-medium transition-all duration-200 cursor-pointer";
  const variantClasses = {
    primary: "bg-white text-black hover:bg-white/60",
    secondary:
      "bg-gray-800 text-white hover:bg-gray-700 border border-gray-700",
  };

  return (
    <button
      className={cn(`${baseClasses} ${variantClasses[variant]} ${className}`)}
      onClick={onClick}
      {...props}
    >
      {children}
    </button>
  );
}
