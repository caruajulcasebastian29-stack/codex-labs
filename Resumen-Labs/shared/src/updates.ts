export type UpdateStatus='idle'|'checking'|'available'|'current'|'downloading'|'ready'|'applying'|'completed'|'failed'|'cancelled';
export interface UpdateJob {
 status:UpdateStatus;
 message:string;
 progress:number|null;
 bytes:number;
 totalBytes:number|null;
 version?:string;
}
export interface UpdateState {
 distribution?:'private-file'|'online';
 supported:boolean;
 currentVersion:string;
 availableVersion:string|null;
 siteUrl:string;
 job:UpdateJob;
 release?:{version:string;sourceCommit:string;createdAt:string};
}
