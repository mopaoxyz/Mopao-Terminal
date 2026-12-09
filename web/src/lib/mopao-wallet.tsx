import {createContext,useContext,type ReactNode,lazy,Suspense} from 'react';

import type {Address,Hex} from 'viem';

export type MopaoWalletState={configured:boolean;ready:boolean;authenticated:boolean;seedPhraseAvailable:boolean;evmAddress?:string;solAddress?:string;login:()=>Promise<void>;logout:()=>Promise<void>;exportWallet:(chain:string)=>Promise<void>;signEvmOrder:(typedData:Record<string,unknown>)=>Promise<Hex>;signText:(message:string)=>Promise<string>;sendEvm:(tx:{to:Address;data?:Hex;value?:bigint;chainId?:number},quiet?:boolean)=>Promise<Hex>;signSol:(bytes:Uint8Array,quiet?:boolean)=>Promise<Uint8Array>;sendSol:(bytes:Uint8Array,quiet?:boolean)=>Promise<string>};

const unavailable=async():Promise<never>=>{throw Error('Mopao sign-in is not activated yet.');};

const fallback:MopaoWalletState={configured:false,ready:true,authenticated:false,seedPhraseAvailable:false,login:unavailable,logout:unavailable,exportWallet:unavailable,signEvmOrder:unavailable,signText:unavailable,sendEvm:unavailable,sendSol:unavailable,signSol:unavailable};

const loadingFallback:MopaoWalletState={...fallback,configured:true,ready:false};
export const MopaoWalletContext=createContext<MopaoWalletState>(fallback);

const PrivyWalletProvider=lazy(()=>import('./privy-wallet'));

export function MopaoWalletProvider({children}:{children:ReactNode}) {
 const appId=import.meta.env.VITE_PRIVY_APP_ID?.trim();
 // An HTTP LAN preview can render the terminal in guest mode.
 if (!appId || !window.isSecureContext) return <MopaoWalletContext.Provider value={fallback}>{children}</MopaoWalletContext.Provider>;
 return <MopaoWalletContext.Provider value={loadingFallback}><Suspense fallback={children}><PrivyWalletProvider appId={appId}>{children}</PrivyWalletProvider></Suspense></MopaoWalletContext.Provider>;
}
export const useMopaoWallet=()=>useContext(MopaoWalletContext);
