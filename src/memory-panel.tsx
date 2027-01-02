import type {ReactNode} from 'react';
type Props={interactionContent?:ReactNode};
export function MemoryPanel({interactionContent}:Props){
 return <div className="memory-workspace">{interactionContent}</div>;
}
