import type {RequestHandler} from 'express';
import {UPDATE_SITE_ORIGIN} from '../../shared/src/update-key';

// The public site embeds the local UI. Project APIs retain their localhost
// origin checks; the parent page receives only the bridge's ready/version event.
export const localWebEmbedding:RequestHandler=(req,res,next)=>{
 res.setHeader('Content-Security-Policy',`frame-ancestors 'self' ${UPDATE_SITE_ORIGIN}; object-src 'none'; base-uri 'self'`);
 res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
 if(req.method==='OPTIONS'&&req.path==='/'&&req.get('Origin')===UPDATE_SITE_ORIGIN&&req.get('Access-Control-Request-Private-Network')==='true'){
  res.setHeader('Access-Control-Allow-Origin',UPDATE_SITE_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Private-Network','true');
  res.setHeader('Vary','Origin');
  res.status(204).end();return;
 }
 next();
};
