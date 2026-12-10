/** Shape of window.__game used by the end-to-end tests. */
export type Api = {
  frame: number;
  screen: string;
  state: { floor: number; turn: number; status: string; pendingBoons: unknown } | null;
  autoplay: (n: number) => void;
  bot: () => void;
};
declare global { interface Window { __game: Api } }
