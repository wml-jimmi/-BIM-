export type Registration = { modelId:string; east:number; north:number; up:number; rotation:number };
export type RhinoRecord = {
  id:string; code:string; name:string; version:number; sourceName:string; size:number;
  status:'uploading'|'processing'|'ready'|'failed'; error?:string; registration?:Registration;
};
export type RhinoObject = {
  id:string; name:string; type:string; materialIndex:number; objectColor:{r:number;g:number;b:number}; userStrings:Record<string,string>;
};
export type RhinoLayer = {
  id:number; name:string; visible:boolean; color:{r:number;g:number;b:number};
  spans:{end:number;object:RhinoObject;member?:RhinoObject}[];
};
export type RhinoIndex = {unit:string; origin:[number,number,number]; objects:number; parts:number; unmeshed:number; layers:RhinoLayer[]};
export type PublishedIfc = {id:string;name:string;version:number;area:string};

