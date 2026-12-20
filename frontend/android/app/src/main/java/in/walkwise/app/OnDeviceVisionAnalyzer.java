package in.walkwise.app;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

public class OnDeviceVisionAnalyzer {
    private static final int YOLOX_SIZE = 416;
    private static final int HAZARD_SIZE = 640;
    private static final int[] YOLOX_STRIDES = {8, 16, 32};

    private static final Map<Integer, String> COCO_CLASSES = new HashMap<>();
    private static final Set<String> VEHICLE_CLASSES = new HashSet<>(Arrays.asList("bicycle", "car", "motorcycle", "bus", "truck"));
    private static final Set<String> ANIMAL_CLASSES = new HashSet<>(Arrays.asList("cat", "dog", "horse", "sheep", "cow"));
    private static final String[] MUNICIPAL_LABELS = {"waste_pile", "pothole", "open_manhole"};
    private static final float[] MUNICIPAL_THRS = {0.25f, 0.35f, 0.40f};

    static {
        COCO_CLASSES.put(0, "person");
        COCO_CLASSES.put(1, "bicycle");
        COCO_CLASSES.put(2, "car");
        COCO_CLASSES.put(3, "motorcycle");
        COCO_CLASSES.put(5, "bus");
        COCO_CLASSES.put(7, "truck");
        COCO_CLASSES.put(15, "cat");
        COCO_CLASSES.put(16, "dog");
        COCO_CLASSES.put(17, "horse");
        COCO_CLASSES.put(18, "sheep");
        COCO_CLASSES.put(19, "cow");
    }

    private final Context ctx;
    private OrtEnvironment env;
    private OrtSession yoloxSession;
    private OrtSession hazardSession;
    private float[] gridX;
    private float[] gridY;
    private float[] gridStrides;
    private int gridCount;

    public OnDeviceVisionAnalyzer(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        buildYoloxGrid();
    }

    private void buildYoloxGrid() {
        int total = 0;
        for (int s : YOLOX_STRIDES) {
            int n = YOLOX_SIZE / s;
            total += n * n;
        }
        gridCount = total;
        gridX = new float[total];
        gridY = new float[total];
        gridStrides = new float[total];
        int idx = 0;
        for (int s : YOLOX_STRIDES) {
            int n = YOLOX_SIZE / s;
            for (int y = 0; y < n; y++) {
                for (int x = 0; x < n; x++) {
                    gridX[idx] = x;
                    gridY[idx] = y;
                    gridStrides[idx] = s;
                    idx++;
                }
            }
        }
    }

    private File ensureAssetFile(String assetName, String outName) throws Exception {
        File out = new File(ctx.getFilesDir(), outName);
        if (out.exists() && out.length() > 1024) {
            return out;
        }
        try (InputStream is = ctx.getAssets().open(assetName);
             FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
        }
        return out;
    }

    private synchronized void ensureSessions() throws Exception {
        if (env == null) {
            env = OrtEnvironment.getEnvironment();
        }
        if (yoloxSession == null) {
            File f = ensureAssetFile("models/yolox_nano.onnx", "yolox_nano.onnx");
            OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
            opts.setIntraOpNumThreads(2);
            yoloxSession = env.createSession(f.getAbsolutePath(), opts);
        }
        if (hazardSession == null) {
            File f = ensureAssetFile("models/municipal_hazards.onnx", "municipal_hazards.onnx");
            OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
            opts.setIntraOpNumThreads(2);
            hazardSession = env.createSession(f.getAbsolutePath(), opts);
        }
    }

    private static class Detection {
        final String label;
        final float conf;
        final float x1, y1, x2, y2;
        final boolean inCorridor;
        final float areaRatio;
        final String source;

        Detection(String label, float conf, float x1, float y1, float x2, float y2, int origW, int origH, String source) {
            this.label = label;
            this.conf = conf;
            this.x1 = Math.max(0f, Math.min(origW, x1));
            this.y1 = Math.max(0f, Math.min(origH, y1));
            this.x2 = Math.max(0f, Math.min(origW, x2));
            this.y2 = Math.max(0f, Math.min(origH, y2));
            float cxNorm = ((this.x1 + this.x2) * 0.5f) / Math.max(1f, origW);
            float bottomNorm = this.y2 / Math.max(1f, origH);
            this.inCorridor = cxNorm >= 0.20f && cxNorm <= 0.80f && bottomNorm >= 0.50f;
            this.areaRatio = ((this.x2 - this.x1) * (this.y2 - this.y1)) / Math.max(1f, origW * origH);
            this.source = source;
        }
    }

    private static class QualityResult {
        final float meanLuma;
        final float glareRatio;
        final float blurVar;
        final boolean degraded;
        final String reason;

        QualityResult(float meanLuma, float glareRatio, float blurVar, boolean degraded, String reason) {
            this.meanLuma = meanLuma;
            this.glareRatio = glareRatio;
            this.blurVar = blurVar;
            this.degraded = degraded;
            this.reason = reason;
        }
    }

    private QualityResult assessQuality(Bitmap bmp) {
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        int step = Math.max(1, Math.min(w, h) / 240);
        int dw = Math.max(1, w / step);
        int dh = Math.max(1, h / step);
        float[] gray = new float[dw * dh];
        double lumaSum = 0.0;
        int glareCnt = 0;

        for (int y = 0; y < dh; y++) {
            int sy = Math.min(h - 1, y * step);
            for (int x = 0; x < dw; x++) {
                int sx = Math.min(w - 1, x * step);
                int p = bmp.getPixel(sx, sy);
                float g = 0.299f * Color.red(p) + 0.587f * Color.green(p) + 0.114f * Color.blue(p);
                gray[y * dw + x] = g;
                lumaSum += g;
                if (g >= 245f) glareCnt++;
            }
        }

        int total = Math.max(1, dw * dh);
        float meanLuma = (float) (lumaSum / total);
        float glareRatio = (float) glareCnt / total;

        double blurVar = 0.0;
        if (dw >= 3 && dh >= 3) {
            int cnt = (dw - 2) * (dh - 2);
            double sum = 0.0;
            double sumSq = 0.0;
            for (int y = 1; y < dh - 1; y++) {
                for (int x = 1; x < dw - 1; x++) {
                    float lap = -4f * gray[y * dw + x]
                        + gray[(y - 1) * dw + x]
                        + gray[(y + 1) * dw + x]
                        + gray[y * dw + (x - 1)]
                        + gray[y * dw + (x + 1)];
                    sum += lap;
                    sumSq += lap * lap;
                }
            }
            double mean = sum / cnt;
            blurVar = Math.max(0.0, (sumSq / cnt) - mean * mean);
        }

        boolean degraded = false;
        String reason = null;
        if (meanLuma < 12f) {
            degraded = true;
            reason = "pocket_or_blocked";
        } else if (meanLuma < 38f) {
            degraded = true;
            reason = "too_dark";
        } else if (glareRatio > 0.25f) {
            degraded = true;
            reason = "headlight_glare";
        } else if (blurVar < 28.0) {
            degraded = true;
            reason = "rain_or_motion_blur";
        }
        return new QualityResult(round1(meanLuma), round3(glareRatio), round1((float) blurVar), degraded, reason);
    }

    private Bitmap letterbox(Bitmap src, int targetSize, float[] outRatio) {
        int w = src.getWidth();
        int h = src.getHeight();
        float ratio = Math.min((float) targetSize / w, (float) targetSize / h);
        outRatio[0] = ratio;
        int nw = Math.max(1, Math.round(w * ratio));
        int nh = Math.max(1, Math.round(h * ratio));
        Bitmap canvasBmp = Bitmap.createBitmap(targetSize, targetSize, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(canvasBmp);
        c.drawColor(Color.rgb(114, 114, 114));
        c.drawBitmap(src, null, new Rect(0, 0, nw, nh), null);
        return canvasBmp;
    }

    private List<Detection> nms(List<Detection> cands, float iouThr) {
        cands.sort((a, b) -> Float.compare(b.conf, a.conf));
        List<Detection> keep = new ArrayList<>();
        boolean[] suppressed = new boolean[cands.size()];
        for (int i = 0; i < cands.size(); i++) {
            if (suppressed[i]) continue;
            Detection a = cands.get(i);
            keep.add(a);
            float areaA = Math.max(0f, a.x2 - a.x1) * Math.max(0f, a.y2 - a.y1);
            for (int j = i + 1; j < cands.size(); j++) {
                if (suppressed[j]) continue;
                Detection b = cands.get(j);
                float xx1 = Math.max(a.x1, b.x1);
                float yy1 = Math.max(a.y1, b.y1);
                float xx2 = Math.min(a.x2, b.x2);
                float yy2 = Math.min(a.y2, b.y2);
                float inter = Math.max(0f, xx2 - xx1) * Math.max(0f, yy2 - yy1);
                float areaB = Math.max(0f, b.x2 - b.x1) * Math.max(0f, b.y2 - b.y1);
                float iou = inter / (areaA + areaB - inter + 1e-6f);
                if (iou > iouThr) suppressed[j] = true;
            }
        }
        return keep;
    }

    private List<Detection> runYolox(Bitmap src, int origW, int origH, float confThr) throws Exception {
        float[] ratioArr = new float[1];
        Bitmap lb = letterbox(src, YOLOX_SIZE, ratioArr);
        float ratio = ratioArr[0];
        int hw = YOLOX_SIZE * YOLOX_SIZE;
        int[] pixels = new int[hw];
        lb.getPixels(pixels, 0, YOLOX_SIZE, 0, 0, YOLOX_SIZE, YOLOX_SIZE);
        lb.recycle();

        float[] data = new float[3 * hw];
        for (int i = 0; i < hw; i++) {
            int p = pixels[i];
            data[i] = Color.blue(p);
            data[hw + i] = Color.green(p);
            data[2 * hw + i] = Color.red(p);
        }

        String inName = yoloxSession.getInputNames().iterator().next();
        long[] shape = {1, 3, YOLOX_SIZE, YOLOX_SIZE};
        Map<Integer, List<Detection>> byClass = new HashMap<>();

        try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(data), shape);
             OrtSession.Result res = yoloxSession.run(Collections.singletonMap(inName, tensor))) {
            float[][][] out = (float[][][]) res.get(0).getValue();
            float[][] preds = out[0];
            int n = Math.min(preds.length, gridCount);
            for (int i = 0; i < n; i++) {
                float[] row = preds[i];
                float obj = row[4];
                if (obj < confThr * 0.5f) continue;
                int bestCls = -1;
                float bestProb = 0f;
                for (int c = 5; c < row.length; c++) {
                    if (row[c] > bestProb) {
                        bestProb = row[c];
                        bestCls = c - 5;
                    }
                }
                if (!COCO_CLASSES.containsKey(bestCls)) continue;
                float score = obj * bestProb;
                if (score < confThr) continue;

                float s = gridStrides[i];
                float cx = (row[0] + gridX[i]) * s;
                float cy = (row[1] + gridY[i]) * s;
                float bw = (float) Math.exp(row[2]) * s;
                float bh = (float) Math.exp(row[3]) * s;
                Detection d = new Detection(
                    COCO_CLASSES.get(bestCls),
                    score,
                    (cx - bw * 0.5f) / ratio,
                    (cy - bh * 0.5f) / ratio,
                    (cx + bw * 0.5f) / ratio,
                    (cy + bh * 0.5f) / ratio,
                    origW,
                    origH,
                    "yolox_nano"
                );
                byClass.computeIfAbsent(bestCls, k -> new ArrayList<>()).add(d);
            }
        }

        List<Detection> out = new ArrayList<>();
        for (List<Detection> list : byClass.values()) {
            out.addAll(nms(list, 0.45f));
        }
        return out;
    }

    private List<Detection> runMunicipalHazards(Bitmap src, int origW, int origH) throws Exception {
        float[] ratioArr = new float[1];
        Bitmap lb = letterbox(src, HAZARD_SIZE, ratioArr);
        float ratio = ratioArr[0];
        int hw = HAZARD_SIZE * HAZARD_SIZE;
        int[] pixels = new int[hw];
        lb.getPixels(pixels, 0, HAZARD_SIZE, 0, 0, HAZARD_SIZE, HAZARD_SIZE);
        lb.recycle();

        float[] data = new float[3 * hw];
        for (int i = 0; i < hw; i++) {
            int p = pixels[i];
            data[i] = Color.red(p) / 255f;
            data[hw + i] = Color.green(p) / 255f;
            data[2 * hw + i] = Color.blue(p) / 255f;
        }

        String inName = hazardSession.getInputNames().iterator().next();
        long[] shape = {1, 3, HAZARD_SIZE, HAZARD_SIZE};
        List<List<Detection>> byClass = new ArrayList<>();
        for (int c = 0; c < MUNICIPAL_LABELS.length; c++) {
            byClass.add(new ArrayList<>());
        }

        try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(data), shape);
             OrtSession.Result res = hazardSession.run(Collections.singletonMap(inName, tensor))) {
            float[][][] out = (float[][][]) res.get(0).getValue();
            float[][] raw = out[0]; // (7, 8400)
            int anchors = raw[0].length;
            for (int i = 0; i < anchors; i++) {
                float cx = raw[0][i];
                float cy = raw[1][i];
                float bw = raw[2][i];
                float bh = raw[3][i];
                for (int c = 0; c < MUNICIPAL_LABELS.length; c++) {
                    float score = raw[4 + c][i];
                    if (score < MUNICIPAL_THRS[c]) continue;
                    byClass.get(c).add(new Detection(
                        MUNICIPAL_LABELS[c],
                        score,
                        (cx - bw * 0.5f) / ratio,
                        (cy - bh * 0.5f) / ratio,
                        (cx + bw * 0.5f) / ratio,
                        (cy + bh * 0.5f) / ratio,
                        origW,
                        origH,
                        "municipal_hazards"
                    ));
                }
            }
        }

        List<Detection> out = new ArrayList<>();
        for (List<Detection> list : byClass) {
            out.addAll(nms(list, 0.45f));
        }
        return out;
    }

    public JSObject analyzeBase64(String base64Image, float confThr) throws Exception {
        long t0 = System.nanoTime();
        String cleaned = base64Image;
        int comma = cleaned.indexOf(',');
        if (comma >= 0) cleaned = cleaned.substring(comma + 1);
        byte[] bytes = Base64.decode(cleaned, Base64.DEFAULT);
        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        if (bmp == null) {
            throw new IllegalArgumentException("Could not decode image bytes.");
        }
        int origW = bmp.getWidth();
        int origH = bmp.getHeight();
        QualityResult q = assessQuality(bmp);
        String modelLabel = "yolox_nano + municipal_hazards (on-device ONNX)";

        JSObject qualityObj = new JSObject();
        qualityObj.put("mean_luma", q.meanLuma);
        qualityObj.put("glare_ratio", q.glareRatio);
        qualityObj.put("blur_variance", q.blurVar);
        qualityObj.put("degraded", q.degraded);
        qualityObj.put("reason", q.reason);

        JSObject sizeObj = new JSObject();
        sizeObj.put("width", origW);
        sizeObj.put("height", origH);

        if (q.degraded) {
            bmp.recycle();
            JSObject out = new JSObject();
            out.put("model", modelLabel);
            out.put("image_size", sizeObj);
            out.put("quality", qualityObj);
            out.put("degraded", true);
            out.put("degrade_reason", q.reason);
            out.put("threat_level", "degraded");
            out.put("advisory", "Vision degraded (" + q.reason.replace('_', ' ') + ") — using map & crossing guard only.");
            out.put("detections", new JSArray());
            out.put("latency_ms", round2((System.nanoTime() - t0) / 1_000_000.0));
            return out;
        }

        ensureSessions();
        List<Detection> dets = new ArrayList<>();
        dets.addAll(runYolox(bmp, origW, origH, confThr));
        dets.addAll(runMunicipalHazards(bmp, origW, origH));
        bmp.recycle();

        dets.sort((a, b) -> {
            int cmp = Boolean.compare(b.inCorridor, a.inCorridor);
            return cmp != 0 ? cmp : Float.compare(b.conf, a.conf);
        });

        boolean manhole = false, pothole = false, waste = false, nearLargeVehicle = false;
        int vehicles = 0;
        Set<String> animals = new TreeSet<>();
        JSArray detArr = new JSArray();

        for (Detection d : dets) {
            if (d.inCorridor) {
                if ("open_manhole".equals(d.label)) manhole = true;
                else if ("pothole".equals(d.label)) pothole = true;
                else if ("waste_pile".equals(d.label)) waste = true;
                else if (VEHICLE_CLASSES.contains(d.label)) {
                    vehicles++;
                    if (d.areaRatio >= 0.08f) nearLargeVehicle = true;
                } else if (ANIMAL_CLASSES.contains(d.label)) {
                    animals.add(d.label);
                }
            }
            JSObject obj = new JSObject();
            obj.put("label", d.label);
            obj.put("confidence", round3(d.conf));
            JSArray bbox = new JSArray();
            bbox.put(round1(d.x1));
            bbox.put(round1(d.y1));
            bbox.put(round1(d.x2));
            bbox.put(round1(d.y2));
            obj.put("bbox", bbox);
            obj.put("in_path_corridor", d.inCorridor);
            obj.put("area_ratio", round3(d.areaRatio));
            obj.put("source", d.source);
            detArr.put(obj);
        }

        String threat;
        String advisory;
        if (manhole) {
            threat = "danger";
            advisory = "Open manhole or drain detected in path — stop and step around.";
        } else if (nearLargeVehicle) {
            threat = "danger";
            advisory = "Vehicle close in forward path — step back and check traffic.";
        } else if (pothole) {
            threat = "caution";
            advisory = "Pothole detected ahead — watch your step.";
        } else if (!animals.isEmpty()) {
            threat = "caution";
            advisory = "Animal (" + String.join(", ", animals) + ") in forward path — watch your step and give space.";
        } else if (waste) {
            threat = "caution";
            advisory = "Obstruction / waste pile detected in footpath ahead.";
        } else if (vehicles > 0) {
            threat = "caution";
            advisory = String.format(Locale.ROOT, "%d vehicle(s) detected in forward path.", vehicles);
        } else {
            threat = "clear";
            advisory = "No close vehicle, animal, pothole, or open manhole detected.";
        }

        JSObject out = new JSObject();
        out.put("model", modelLabel);
        out.put("image_size", sizeObj);
        out.put("quality", qualityObj);
        out.put("degraded", false);
        out.put("degrade_reason", (Object) null);
        out.put("threat_level", threat);
        out.put("advisory", advisory);
        out.put("detections", detArr);
        out.put("latency_ms", round2((System.nanoTime() - t0) / 1_000_000.0));
        return out;
    }

    private static float round1(float v) {
        return Math.round(v * 10f) / 10f;
    }

    private static float round3(float v) {
        return Math.round(v * 1000f) / 1000f;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
