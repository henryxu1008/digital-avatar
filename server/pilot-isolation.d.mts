import type {ClientBase,Pool} from 'pg';

type Env=NodeJS.ProcessEnv;
export function pilotRedisBinding(env:Env):{key:string;tag:string};
export function pilotRedis(env:Env,signal?:AbortSignal):Wallet;
type Wallet=(command:(string|number)[])=>Promise<unknown>;
type Identity={schoolId:string;issuer:string;origin:string;projectId:string};
export function readPilotBinding(pool:Pool):Promise<Identity>;
export function boundPilot(pool:Pool|ClientBase,env:Env):Promise<Identity>;
export function verifyPilotDatabase(env:Env,pool:Pool|ClientBase):Promise<void>;
export function initializePilotDatabase(env:Env,pool:Pool):Promise<void>;
export function verifyPilotRedis(env:Env,redis:Wallet):Promise<void>;
export function initializePilotRedis(env:Env,redis:Wallet):Promise<void>;
export function verifyPilotFiles(env:Env,mode?:'web'|'execution'):void;
export function executionSite(identity:Pick<Identity,'schoolId'|'issuer'|'origin'>&{key:string}):string;
export function verifyPilotExecution(env:Env,signal?:AbortSignal,ready?:boolean):Promise<void>;
export function initializePilotFiles(env:Env,mode?:'web'|'execution'):void;
export function pilotStores(env:Env,options?:{pool?:Pool;redis?:Wallet;initialize?:boolean;ready?:boolean;startup?:boolean;signal?:AbortSignal}):Promise<void>;
