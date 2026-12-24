// SPDX-License-Identifier: LGPL-2.1-or-later
// Inference for cross-encoder/ms-marco-TinyBERT-L2-v2.
// Freestanding wasm32, no host imports. One workspace per instance.
#define EXPORT(name) __attribute__((export_name(#name)))
enum { V = 30522, N = 96, H = 128, D = H/2, F = 4*H };

typedef struct { float gain[H], bias[H]; } Norm;
typedef struct {
    float qkv[3*H*H], qkv_bias[3*H];
    float attention[H*H], attention_bias[H];
    Norm attention_norm;
    float up[F*H], up_bias[F];
    float down[H*F], down_bias[H];
    Norm output_norm;
} Layer;

// The file stores the exact contents of this structure after its 16-byte header.
typedef struct {
    signed char words[V][H];
    float scales[V], positions[N][H], segments[2][H];
    Norm embedding_norm;
    Layer layers[2];
    float pool[H*H], pool_bias[H];
    float classifier[H], bias;
} Model;
static Model model;
static unsigned tokens[N], rows;
static float hidden[N*H], qkv[N*3*H], context[N*H], residual[N*H], ff[N*F];

EXPORT(weights) Model *weights(void) { return &model; }
EXPORT(weightBytes) unsigned weightBytes(void) { return sizeof(Model); }
EXPORT(ids) unsigned *ids(void) { return tokens; }

// Softmax, GELU and tanh only need exp(x) for x <= 0. Reduce by the nearest
// multiple of log(2) and evaluate the degree-seven Taylor series on ±0.347.
static float exp_negative(float x) {
    if (x < -87.0f) return 0;
    int k = (int)(x * 1.44269504f - 0.5f);
    float r = (x - k * 0.693145751953125f) - k * 1.42860682e-6f;
    union { unsigned u; float f; } scale = { .u = (unsigned)(k+127) << 23 };
    float p = 1.0f/5040;
    p = 1.0f/720 + r*p;
    p = 1.0f/120 + r*p;
    p = 1.0f/24 + r*p;
    p = 1.0f/6 + r*p;
    p = 0.5f + r*p;
    return scale.f * (1.0f + r*(1.0f + r*p));
}

// GELU(x) = x * Phi(x). Approximate erfc via Abramowitz & Stegun 7.1.26.
static float gelu(float x) {
    float z = __builtin_fabsf(x) * 0.707106781f;
    float t = 1 / (1 + 0.3275911f*z);
    float p = ((((1.061405429f*t - 1.453152027f)*t + 1.421413741f)*t
                - 0.284496736f)*t + 0.254829592f)*t;
    float tail = 0.5f * p * exp_negative(-z*z);
    return x * (x < 0 ? tail : 1-tail);
}

static void normalize(float *x, const Norm *norm) {
    float mean = 0, variance = 0;
    for (int i=0; i<H; ++i) mean += x[i];
    mean /= H;
    for (int i=0; i<H; ++i) {
        x[i] -= mean;
        variance += x[i]*x[i];
    }
    float inv = 1 / __builtin_sqrtf(variance/H + 1e-12f);
    for (int i=0; i<H; ++i) x[i] = x[i]*inv*norm->gain[i] + norm->bias[i];
}

EXPORT(begin) void begin(unsigned count, unsigned second) {
    if (count > N || count < 3 || second < 2 || second >= count) __builtin_trap();
    rows = count;
    for (unsigned i=0; i<count; ++i) {
        unsigned token = tokens[i];
        if (token >= V) __builtin_trap();
        float *x = hidden + i*H;
        for (int j=0; j<H; ++j)
            x[j] = model.words[token][j] * model.scales[token]
                 + model.segments[i >= second][j] + model.positions[i][j];
        normalize(x, &model.embedding_norm);
    }
}

// Every projection width (including one attention head) is a multiple of 16.
typedef float V4 __attribute__((vector_size(16), aligned(4), may_alias));
static float dot(const float *a, const float *b, unsigned width) {
    V4 s0 = {0}, s1 = {0}, s2 = {0}, s3 = {0};
    for (unsigned i=0; i<width; i+=16) {
        const V4 *x = (const V4 *)(a+i), *y = (const V4 *)(b+i);
        s0 += x[0]*y[0];
        s1 += x[1]*y[1];
        s2 += x[2]*y[2];
        s3 += x[3]*y[3];
    }
    V4 s = (s0+s1) + (s2+s3);
    return (s[0]+s[1]) + (s[2]+s[3]);
}

// Each invocation handles exactly one unpadded question/passage pair.
// Both heads attend to every token, including [CLS] and both [SEP] markers.
static void attend(void) {
    for (unsigned i=0; i<rows; ++i) {
        for (int head=0; head<H; head+=D) {
            const float *query = qkv + i*3*H + head;
            float scores[N], maximum = -__builtin_inff(), denom = 0;
            for (unsigned j=0; j<rows; ++j) {
                const float *key = qkv + j*3*H + H + head;
                scores[j] = dot(query, key, D) / 8.0f;
                if (scores[j] > maximum) maximum = scores[j];
            }
            for (unsigned j=0; j<rows; ++j) {
                scores[j] = exp_negative(scores[j] - maximum);
                denom += scores[j];
            }
            float *out = context + i*H + head;
            for (int k=0; k<D; ++k) out[k] = 0;
            for (unsigned j=0; j<rows; ++j) {
                const float *value = qkv + j*3*H + 2*H + head;
                float prob = scores[j] / denom;
                for (int k=0; k<D; ++k) out[k] += prob * value[k];
            }
        }
    }
}

// Descriptor ABI shared with the optional JS accelerator. Weights are
// [outputs, inputs] and activations are row-major, one row per token.
typedef struct {
    const float *input, *weight, *bias;
    float *output;
    unsigned inputs, outputs;
} Projection;
#define STAGES(layer) \
    {hidden, layer.qkv, layer.qkv_bias, qkv, H, 3*H}, \
    {context, layer.attention, layer.attention_bias, residual, H, H}, \
    {hidden, layer.up, layer.up_bias, ff, H, F}, \
    {ff, layer.down, layer.down_bias, residual, F, H}
static const Projection projections[] = { STAGES(model.layers[0]), STAGES(model.layers[1]) };

EXPORT(describe) const Projection *describe(unsigned stage) {
    if (stage >= 8) __builtin_trap();
    return projections + stage;
}

EXPORT(dense) void dense(unsigned stage) {
    const Projection *p = describe(stage);
    for (unsigned i=0; i<rows; ++i) {
        const float *x = p->input + i*p->inputs;
        for (unsigned j=0; j<p->outputs; ++j)
            p->output[i*p->outputs+j] = dot(x, p->weight+j*p->inputs, p->inputs) + p->bias[j];
    }
}

EXPORT(activate) void activate(unsigned stage) {
    if (stage >= 8) __builtin_trap();
    const Layer *layer = &model.layers[stage/4];
    switch (stage % 4) {
        case 0: attend(); break;
        case 2:
            for (unsigned i=0; i<rows*F; ++i) ff[i] = gelu(ff[i]);
            break;
        default:
            for (unsigned i=0; i<rows*H; ++i) hidden[i] += residual[i];
            for (unsigned i=0; i<rows; ++i)
                normalize(hidden+i*H, stage%4 == 1 ? &layer->attention_norm : &layer->output_norm);
    }
}

EXPORT(logit) float logit(void) {
    float pooled[H];
    for (int i=0; i<H; ++i) {
        float x = dot(hidden, model.pool + i*H, H) + model.pool_bias[i];
        float z = exp_negative(-2 * __builtin_fabsf(x));
        pooled[i] = __builtin_copysignf((1-z)/(1+z), x);
    }
    return dot(pooled, model.classifier, H) + model.bias;
}
