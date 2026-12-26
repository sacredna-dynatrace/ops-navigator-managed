/** "12. 26. 19:22" in the browser's time zone. */
export const shortTime = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "-" : at.toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
};
