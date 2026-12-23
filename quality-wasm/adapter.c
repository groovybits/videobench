// SPDX-License-Identifier: LGPL-2.1-or-later
#include <libvmaf/libvmaf.h>
#include "read_json_model.h"
#include "models.h"
#include "thread_pool.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
int vmaf_thread_pool_create(VmafThreadPool **p,VmafThreadPoolConfig cfg) { return -ENOSYS; }
int vmaf_thread_pool_enqueue(VmafThreadPool *p,void (*f)(void*,void**),void *data,size_t n) { return -ENOSYS; }
int vmaf_thread_pool_wait(VmafThreadPool *p) { return p ? -ENOSYS : 0; }
int vmaf_thread_pool_destroy(VmafThreadPool *p) { return p ? -ENOSYS : 0; }
#define PUBLIC(s) __attribute__((export_name(s)))
static VmafContext *ctx;
static VmafModel *models[3];
static unsigned width,height,count,max_pairs;
static uint8_t *data;
static int closed;
PUBLIC("start") int start(unsigned w,unsigned h) {
    const unsigned longer=w>h?w:h, shorter=w<h?w:h;
    if(longer<320 || longer>1920 || shorter<180 || shorter>1080 ||
       ((w|h)&1) || ctx || closed) return -1;
    max_pairs=943718400u/(w*h);
    if(max_pairs>4096) max_pairs=4096;
    width=w; height=h;
    data=malloc(w*h*3);
    if(!data || vmaf_init(&ctx,(VmafConfiguration){.n_threads=0,.n_subsample=1})) return -2;
    const char *json[]={model0,model1,model2};
    const char *names[]={"neg","v1","legacy"};
    for(int i=0;i<3;i++) {
        VmafModelConfig cfg={.name=names[i]};
        if(vmaf_read_json_model_from_buffer(&models[i],&cfg,json[i],strlen(json[i]))) return -3;
        if(i==1){
            VmafFeatureDictionary *dict=NULL;
            // The caller hands us pictures already fitted to this common grid.
            char cols[5],rows[5];
            snprintf(cols,sizeof(cols),"%u",w);
            snprintf(rows,sizeof(rows),"%u",h);
            if(vmaf_feature_dictionary_set(&dict,"enc_width",cols) ||
               vmaf_feature_dictionary_set(&dict,"enc_height",rows) ||
               vmaf_feature_dictionary_set(&dict,"enc_bitdepth","8") ||
               vmaf_model_feature_overload(models[i],"cambi",dict)) return -4;
        }
        if(vmaf_use_features_from_model(ctx,models[i])) return -5;
    }
    VmafFeatureDictionary *dict=NULL;
    if(vmaf_use_feature(ctx,"psnr",NULL) || vmaf_use_feature(ctx,"float_ssim",NULL) ||
       vmaf_feature_dictionary_set(&dict,"full_ref","true") ||
       vmaf_use_feature(ctx,"cambi",dict)) return -6;
    return (int)(uintptr_t)data;
}
PUBLIC("add") int add(void) {
    if(!ctx || closed || count>=max_pairs) return -1;
    uint8_t *ptr=data;
    VmafPicture pic[2]={0};
    for(int side=0;side<2;side++){
        VmafPicture *f=&pic[side];
        if(vmaf_picture_alloc(f,VMAF_PIX_FMT_YUV420P,8,width,height)) return -2;
        for(int plane=0;plane<3;plane++) {
            for(unsigned y=0;y<f->h[plane];y++){
                memcpy((uint8_t*)f->data[plane]+y*f->stride[plane],ptr,f->w[plane]);
                ptr+=f->w[plane];
            }
        }
    }
    return vmaf_read_pictures(ctx,pic,pic+1,count++);
}
PUBLIC("flush") int flush(void) {
    if(!ctx || closed || !count) return -1;
    closed=1;
    return vmaf_read_pictures(ctx,NULL,NULL,0);
}
PUBLIC("score") double score(unsigned i,unsigned key) {
    const char *names[]={"psnr_y","psnr_cb","psnr_cr","float_ssim","Cambi_feature_cambi_score","cambi_source","cambi_full_reference"};
    if(!ctx || !closed || i>=count || key>=10) return NAN;
    double v;
    int err=key<3 ? vmaf_score_at_index(ctx,models[key],&v,i)
                  : vmaf_feature_score_at_index(ctx,names[key-3],&v,i);
    return err ? NAN : v;
}
PUBLIC("close") int close_scoring(void){
    if(!ctx) return -1;
    int ret=vmaf_close(ctx);
    for(int i=0;i<3;i++) vmaf_model_destroy(models[i]);
    free(data);
    ctx=NULL;
    closed=1;
    return ret;
}
