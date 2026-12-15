import type {ReactNode} from 'react';
type Name='help'|'stats'|'theme'|'close'|'forward'|'external';
const shapes:Record<Name,ReactNode>={
  help:<><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2.5-3 4.5m0 2.7h.01"/></>,
  stats:<><path d="M4 20h16M7 16v-4m5 4V4m5 12V8"/></>,
  theme:<><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none"/></>,
  close:<path d="m6 6 12 12M18 6 6 18"/>,
  forward:<path d="M4.5 12h14m-5-5 5 5-5 5"/>,
  external:<path d="M6 18 18 6M9 6h9v9"/>,
};
export function Icon({name}:{name:Name}){
  return <svg className="icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}
