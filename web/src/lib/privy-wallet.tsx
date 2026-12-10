import {EVM_LIMIT_CHAINS} from './limit-orders';
import {useLayoutEffect} from 'react';

import {PrivyProvider,usePrivy,useWallets,useSendTransaction,useSignTypedData,useSignMessage,useExportWallet} from '@privy-io/react-auth';

import {useWallets as useSolanaWallets,useSignAndSendTransaction,useSignTransaction,useExportWallet as useExportSolanaWallet,toSolanaWalletConnectors} from '@privy-io/react-auth/solana';

import {bsc} from 'viem/chains';

import {walletEvmChains} from './portfolio-chain';

import bs58 from 'bs58';
import {createSolanaRpc,createSolanaRpcSubscriptions} from '@solana/kit';
import {SOLANA_RPC_HTTP,SOLANA_RPC_WS} from './solana-rpc';

const solanaRpcConfig = {rpcs:{'solana:mainnet':{
 rpc:createSolanaRpc(SOLANA_RPC_HTTP),
 rpcSubscriptions:createSolanaRpcSubscriptions(SOLANA_RPC_WS),
 blockExplorerUrl:'https://explorer.solana.com'
}}};

import type {MopaoWalletState} from './mopao-wallet';

/** Reads Privy's state and hands it to the app, which sits outside PrivyProvider so it is never redrawn from scratch when this loads. */
function Bridge({onState}:{onState:(state:MopaoWalletState)=>void}){

 const auth=usePrivy();const evm=useWallets();const sol=useSolanaWallets();const {sendTransaction}=useSendTransaction();const {signTypedData}=useSignTypedData();const {signMessage}=useSignMessage();const {signAndSendTransaction}=useSignAndSendTransaction();const {signTransaction}=useSignTransaction();const evmExport=useExportWallet();const solExport=useExportSolanaWallet();

 // Login wallets establish identity only. Never use an external wallet for execution.

 const evmWallet=auth.authenticated?evm.wallets.find(w=>w.walletClientType==='privy'):undefined;

 const solAccount=auth.user?.linkedAccounts.find(a=>a.type==='wallet'&&a.chainType==='solana'&&a.walletClientType==='privy');

 const solWallet=auth.authenticated?sol.wallets.find(w=>solAccount?.type==='wallet'&&w.address===solAccount.address):undefined;

 const value:MopaoWalletState={configured:true,ready:auth.ready&&evm.ready&&sol.ready,authenticated:auth.authenticated,seedPhraseAvailable:Boolean(evmWallet&&!evmWallet.imported),evmAddress:evmWallet?.address,solAddress:solWallet?.address,

 login:async()=>{auth.login();},logout:auth.logout,

 exportWallet:async(chain)=>{const address=chain==='501'?solWallet?.address:evmWallet?.address;if(!address)throw Error('Trading wallet is not ready');document.documentElement.classList.add('mopao-export-mode');try{if(chain==='501')await solExport.exportWallet({address});else await evmExport.exportWallet({address});}finally{document.documentElement.classList.remove('mopao-export-mode');}},

 signText:async(message)=>{if(!evmWallet||!auth.authenticated)throw Error('Sign in to your Mopao trading wallet');const result=await signMessage({message},{address:evmWallet.address,uiOptions:{showWalletUIs:false}});return result.signature as string;},signEvmOrder:async(typedData)=>{if(!evmWallet||!auth.authenticated)throw Error('Sign in to your Mopao trading wallet');const domain=typedData.domain as {chainId?:number;verifyingContract?:string};const chainId=Number(domain?.chainId),limit=EVM_LIMIT_CHAINS[String(chainId)];if(!limit||domain.verifyingContract?.toLowerCase()!==limit.contract)throw Error('Unsupported order signing domain');await evmWallet.switchChain(chainId);const result=await signTypedData(typedData as unknown as Parameters<typeof signTypedData>[0],{address:evmWallet.address,uiOptions:{showWalletUIs:false}});return result.signature as `0x${string}`;},

 sendEvm:async(tx,quiet=false)=>{if(!evmWallet||!auth.authenticated)throw Error('Sign in to your Mopao trading wallet');const chainId=tx.chainId??56;if(!walletEvmChains.some(c=>c.id===chainId))throw Error('Unsupported network');await evmWallet.switchChain(chainId);const result=await sendTransaction({...tx,chainId},{address:evmWallet.address,uiOptions:{showWalletUIs:!quiet}});return result.hash;},

 signSol:async(bytes,quiet=false)=>{if(!solWallet||!auth.authenticated)throw Error('Sign in to your Mopao trading wallet');const result=await signTransaction({transaction:bytes,wallet:solWallet,chain:'solana:mainnet',options:{uiOptions:{showWalletUIs:!quiet}}});return result.signedTransaction;},

 sendSol:async(bytes,quiet=false)=>{if(!solWallet||!auth.authenticated)throw Error('Sign in to your Mopao trading wallet');const result=await signAndSendTransaction({transaction:bytes,wallet:solWallet,chain:'solana:mainnet',options:{uiOptions:{showWalletUIs:!quiet}}});return bs58.encode(result.signature);}

 };useLayoutEffect(()=>{onState(value);});return null;

}

export default function PrivyWalletProvider({appId,onState}:{appId:string;onState:(state:MopaoWalletState)=>void}){return <PrivyProvider appId={appId} config={{solana:solanaRpcConfig,loginMethods:['google','wallet'],appearance:{theme:'#fff6ea',accentColor:'#f07a2a',landingHeader:'Sign in to Mopao',loginMessage:'Your trading wallets, in one account.',logo:<img className="mopao-login-art" src="/themes/light/bao-goggles.webp" alt="Mopao mascot"/>,walletChainType:'ethereum-and-solana'},defaultChain:bsc,supportedChains:walletEvmChains,embeddedWallets:{ethereum:{createOnLogin:'all-users'},solana:{createOnLogin:'all-users'}},externalWallets:{solana:{connectors:toSolanaWalletConnectors()}}}}><Bridge onState={onState}/></PrivyProvider>;}

