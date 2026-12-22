import {describe,it,expect} from 'vitest'
import {resolveAppMode} from './appMode'
describe('immutable application modes',()=>{
 it('defaults release and unknown values to consumer candidate',()=>{for(const v of [undefined,'invalid','development'])expect(resolveAppMode(v,false)).toBe('release-candidate')})
 it('enables compatibility only explicitly',()=>{expect(resolveAppMode('compatibility',false)).toBe('compatibility');expect(resolveAppMode('acceptance',false)).toBe('acceptance')})
 it('development fallback requires a development build',()=>{expect(resolveAppMode(undefined,true)).toBe('development');expect(resolveAppMode('production',true)).toBe('production');expect(resolveAppMode('bad',true)).toBe('release-candidate')})
})
