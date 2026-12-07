import {test} from "node:test";
import assert from "node:assert/strict";
import {languages,getLanguage,translate} from "../web/src/lib/language";
test("seven languages, English default and safe unknown fallback",()=>{const values=new Map<string,string>();Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:(k:string)=>values.get(k)??null}});assert.equal(languages.length,7);assert.equal(getLanguage(),"en");assert.equal(translate("Home"),"Home");values.set("mopao.language","ja");assert.equal(translate("Home"),"ホーム");assert.equal(translate("Token XYZ"),"Token XYZ");values.set("mopao.language","id");assert.equal(translate("Buy"),"Beli");values.set("mopao.language","invalid");assert.equal(getLanguage(),"en");});
