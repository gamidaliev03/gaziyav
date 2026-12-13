// Offline renderer for the Gaziyav sample. Writes RGBA frames to stdout.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <cstdio>
#include <cstdlib>

struct Params { unsigned width, height, shot, frame, fps, subdiv; };

int main(int argc, char** argv) {
    @autoreleasepool {
        if (argc != 8) {
            fprintf(stderr, "usage: sea shot width height first count fps subdivisions\n");
            return 1;
        }
        Params p = {(unsigned)atoi(argv[2]), (unsigned)atoi(argv[3]), (unsigned)atoi(argv[1]),
                    (unsigned)atoi(argv[4]), (unsigned)atoi(argv[6]), (unsigned)atoi(argv[7])};
        const int count = atoi(argv[5]);
        if (p.width < 1 || p.width > 4096 || p.height < 1 || p.height > 4096 ||
            p.shot > 4 || count < 1 || p.subdiv < 1 || p.subdiv > 4 || !p.fps) return 1;
        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device) { fprintf(stderr, "A Metal device is required\n"); return 1; }
        NSError* error = nil;
        NSString* source = [NSString stringWithContentsOfFile:@"sea.metal" encoding:NSUTF8StringEncoding error:&error];
        if (!source) { NSLog(@"%@", error); return 1; }
        id<MTLLibrary> lib = [device newLibraryWithSource:source options:nil error:&error];
        if (!lib) { NSLog(@"%@", error); return 1; }
        id<MTLComputePipelineState> pipeline = [device newComputePipelineStateWithFunction:[lib newFunctionWithName:@"coast"] error:&error];
        if (!pipeline) { NSLog(@"%@", error); return 1; }
        id<MTLCommandQueue> queue = [device newCommandQueue];
        const size_t len = p.width * p.height * 4;
        id<MTLBuffer> pixels = [device newBufferWithLength:len options:MTLResourceStorageModeShared];
        for (int i=0; i<count; ++i, ++p.frame) @autoreleasepool {
            id<MTLCommandBuffer> buffer = [queue commandBuffer];
            id<MTLComputeCommandEncoder> enc = [buffer computeCommandEncoder];
            [enc setComputePipelineState:pipeline];
            [enc setBuffer:pixels offset:0 atIndex:0];
            [enc setBytes:&p length:sizeof(p) atIndex:1];
            [enc dispatchThreads:MTLSizeMake(p.width,p.height,1) threadsPerThreadgroup:MTLSizeMake(16,8,1)];
            [enc endEncoding];
            [buffer commit];
            [buffer waitUntilCompleted];
            if (buffer.error) { NSLog(@"%@",buffer.error); return 1; }
            if (fwrite([pixels contents],1,len,stdout)!=len) return 1;
            if (count > 1 && (i+1)%30 == 0) fprintf(stderr, "Shot %d · %d/%d\n", p.shot,i+1,count);
        }
    }
    return 0;
}
