import {expect,it} from 'vitest'
import {libraryError} from './libraryApi'
it('distinguishes transport, auth, quota, response, decoding, download, count and local save errors',()=>{
 const codes=['INVALID_API_KEY','FORBIDDEN','BILLING_OR_QUOTA','RATE_LIMITED','UPSTREAM_UNAVAILABLE','NETWORK_ERROR','TIMEOUT','IMAGE_RESPONSE_CONTENT_TYPE','IMAGE_DECODE_FAILED','IMAGE_CORRUPT','IMAGE_COUNT_MISMATCH','IMAGE_DOWNLOAD_FAILED','IMAGE_DOWNLOAD_TIMEOUT','IMAGE_DOWNLOAD_CONTENT_TYPE','IMAGE_SAVE_FAILED']
 const messages=codes.map(code=>libraryError({code}))
 expect(new Set(messages).size).toBe(codes.length)
 expect(libraryError({code:'IMAGE_SAVE_FAILED'})).toContain('勿重复付费生成')
 expect(libraryError({code:'IMAGE_COUNT_MISMATCH'})).toContain('数量')
 expect(libraryError({code:'IMAGE_DOWNLOAD_TIMEOUT'})).toContain('下载超时')
})
