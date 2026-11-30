import { GraduationCap } from "lucide-react";

interface LoadingScreenProps {
  message?: string;
}

export function LoadingScreen({ message = "Loading your coaching workspace..." }: LoadingScreenProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-200">
        <GraduationCap className="h-7 w-7 animate-pulse" />
      </div>
      <p className="mt-4 text-lg font-extrabold tracking-tight text-[#0F172A]">CoachingDesk</p>
      <p className="mt-1 text-sm font-medium text-[#334155]">{message}</p>
    </div>
  );
}
