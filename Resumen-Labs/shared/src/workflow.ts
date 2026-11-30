export const WORKFLOW_STEPS=[
 {id:1,title:'Película',description:'Carga el archivo y comprueba que es la película correcta.'},
 {id:2,title:'Diálogos',description:'Obtén el texto de la película o importa sus subtítulos.'},
 {id:3,title:'Copiar para tu IA',description:'Copia el bloque completo y pide el guion de Max y Rex.'},
 {id:4,title:'Insertar y revisar',description:'Pega la respuesta de tu IA y revisa lo que van a decir.'},
 {id:5,title:'Voces',description:'Escucha a Max y Rex y genera la narración.'},
 {id:6,title:'Montaje',description:'Revisa las imágenes que acompañan al guion y genera el video.'},
 {id:7,title:'Descarga',description:'Descarga el video final.'},
] as const;
export type WorkflowStep=typeof WORKFLOW_STEPS[number]['id'];
export type WorkflowJob={step:WorkflowStep;label:string;message:string;cancelPath:string};
export type WorkflowProgress={
 projectId:string;
 analysis:{count:number;revision:string|null;ready:boolean};
 script:{exists:boolean;reviewed:boolean;stale:boolean;revision:string|null};
 audio:{exists:boolean;ready:boolean;stale:boolean};
 montage:{exists:boolean;ready:boolean;stale:boolean;download:string|null};
 avatars:{exists:boolean;ready:boolean;stale:boolean;download:string|null};
 jobs:WorkflowJob[];
};
export function workflowAccess(p:WorkflowProgress){
 const dialogue=p.analysis.ready,script=dialogue&&p.script.exists&&!p.script.stale;
 const voice=script&&p.script.reviewed,audio=voice&&p.audio.ready;
 const montage=audio&&p.montage.ready;
 return {
  available:[true,true,dialogue,dialogue,voice,audio,montage],
  complete:[true,dialogue,script,voice,audio,montage,montage],
  nextStep:(!dialogue?2:!script?3:!voice?4:!audio?5:!montage?6:7) as WorkflowStep,
 };
}
