import {createContext,useContext,useEffect,useMemo,useState,type ReactNode,lazy,Suspense} from 'react';
import {CrashGuard} from '../components/CrashGuard';

import type {Address,Hex} from 'viem';

export type MopaoWalletState={configured:boolean;ready:boolean;authenticated:boolean;seedPhraseAvailable:boolean;evmAddress?:string;solAddress?:string;login:()=>Promise<void>;logout:()=>Promise<void>;exportWallet:(chain:string)=>Promise<void>;signEvmOrder:(typedData:Record<string,unknown>)=>Promise<Hex>;signText:(message:string)=>Promise<string>;sendEvm:(tx:{to:Address;data?:Hex;value?:bigint;chainId?:number},quiet?:boolean)=>Promise<Hex>;signSol:(bytes:Uint8Array,quiet?:boolean)=>Promise<Uint8Array>;sendSol:(bytes:Uint8Array,quiet?:boolean)=>Promise<string>};

const unavailable=async():Promise<never>=>{throw Error('Mopao sign-in is not activated yet.');};

const fallback:MopaoWalletState={configured:false,ready:true,authenticated:false,seedPhraseAvailable:false,login:unavailable,logout:unavailable,exportWallet:unavailable,signEvmOrder:unavailable,signText:unavailable,sendEvm:unavailable,sendSol:unavailable,signSol:unavailable};

const loadingFallback:MopaoWalletState={...fallback,configured:true,ready:false};
export const MopaoWalletContext=createContext<MopaoWalletState>(fallback);

const PrivyWalletProvider=lazy(()=>import('./privy-wallet'));
// The sign-in code failed to load or start: the app stays usable, and Sign In reloads to try again.
const brokenSignIn:MopaoWalletState={...fallback,configured:true,login:async()=>window.location.reload()};

function SignInFailed({onState}:{onState:(state:MopaoWalletState)=>void}){
 useEffect(()=>{onState(brokenSignIn);},[onState]);
 return null;
}

export function MopaoWalletProvider({children}:{children:ReactNode}) {
 const appId=import.meta.env.VITE_PRIVY_APP_ID?.trim();
 // An HTTP LAN preview can render the terminal in guest mode.
 const enabled=Boolean(appId)&&window.isSecureContext;
 const [state,setState]=useState<MopaoWalletState>(loadingFallback);
 // Privy loads beside the app, not around it: the pages show at once and stay as they are when sign-in becomes ready.
 // Memoised so that publishing its state does not draw Privy again.
 const signIn=useMemo(()=>enabled?<CrashGuard fallback={<SignInFailed onState={setState}/>}><Suspense fallback={null}><PrivyWalletProvider appId={appId!} onState={setState}/></Suspense></CrashGuard>:null,[enabled,appId]);
 return <MopaoWalletContext.Provider value={enabled?state:fallback}>{children}{signIn}</MopaoWalletContext.Provider>;
}
export const useMopaoWallet=()=>useContext(MopaoWalletContext);
