package cn.daleme.tryonprobe;

final class ArPose {
    static final int LEFT_SHOULDER = 5, RIGHT_SHOULDER = 6;
    static final int LEFT_ELBOW = 7, RIGHT_ELBOW = 8;
    static final int LEFT_WRIST = 9, RIGHT_WRIST = 10;
    static final int LEFT_HIP = 11, RIGHT_HIP = 12;
    private static final float VISIBLE = .28f;

    static final class Point {
        final float x, y, confidence;

        Point(float x, float y, float confidence) { this.x = x; this.y = y; this.confidence = confidence; }
        boolean visible() { return confidence >= VISIBLE && Float.isFinite(x) && Float.isFinite(y); }
        Point plus(Point other) { return new Point(x + other.x, y + other.y, confidence); }
        Point minus(Point other) { return new Point(x - other.x, y - other.y, confidence); }
        Point scale(float amount) { return new Point(x * amount, y * amount, confidence); }
        Point normal() { return new Point(-y, x, confidence); }
        float length() { return (float) Math.hypot(x, y); }
        float dot(Point other) { return x * other.x + y * other.y; }
        Point unit() { return scale(1 / Math.max(length(), .001f)); }
        Point interpolate(Point other, float amount) {
            return new Point(x + (other.x - x) * amount, y + (other.y - y) * amount, other.confidence);
        }
    }

    static final class Arm {
        final float[] upper, lower;
        final Point wrist, handDirection;
        final boolean crossesTorso;

        Arm(float[] upper, float[] lower, Point wrist, Point handDirection, boolean crossesTorso) {
            this.upper = upper; this.lower = lower; this.wrist = wrist;
            this.handDirection = handDirection; this.crossesTorso = crossesTorso;
        }
    }

    static final class Fit {
        final float[] torso;
        final Arm left, right;
        final float width;

        Fit(float[] torso, Arm left, Arm right, float width) {
            this.torso = torso; this.left = left; this.right = right; this.width = width;
        }
    }

    private ArPose() { }

    static Point[] smooth(Point[] previous, Point[] current, float amount) {
        if (previous == null) return current;
        Point[] filtered = new Point[current.length];
        for (int i = 0; i < current.length; i++) {
            Point before = previous[i], after = current[i];
            filtered[i] = before.visible() && after.visible() ? before.interpolate(after, amount) : after;
        }
        return filtered;
    }

    static Fit fit(Point[] pose, int frameWidth, int frameHeight) {
        Point a = pose[LEFT_SHOULDER], b = pose[RIGHT_SHOULDER];
        if (!inFrame(a, frameWidth, frameHeight) || !inFrame(b, frameWidth, frameHeight)) return null;
        boolean leftFirst = a.x < b.x;
        Point left = leftFirst ? a : b, right = leftFirst ? b : a;
        Point shoulderLine = right.minus(left);
        float width = shoulderLine.length();
        if (width < frameWidth * .085f || shoulderLine.x < width * .65f) return null;
        Point lateral = shoulderLine.unit(), center = left.interpolate(right, .5f);
        Point firstHip = pose[leftFirst ? LEFT_HIP : RIGHT_HIP];
        Point secondHip = pose[leftFirst ? RIGHT_HIP : LEFT_HIP];
        Point down = lateral.normal();
        float length = width * 1.24f;
        float hemWidth = width * .95f;
        if (firstHip.visible() && secondHip.visible()) {
            Point hipCenter = firstHip.interpolate(secondHip, .5f);
            Point body = hipCenter.minus(center);
            float depth = body.dot(down);
            if (depth > width * .65f && depth < frameHeight * .68f) {
                length = Math.min(depth * 1.12f, frameHeight * .65f);
                if (width < length * .33f) return null;
                down = down.interpolate(body.unit(), .63f).unit();
                hemWidth = clamp(Math.abs(secondHip.minus(firstHip).dot(lateral)) * 1.16f, width * .77f, width * 1.10f);
            }
        }
        Point hem = center.plus(down.scale(length));
        Point shoulderLift = down.scale(-width * .055f);
        Point topLeft = left.plus(shoulderLift), topRight = right.plus(shoulderLift);
        float[] torso = quad(topLeft, topRight, hem.plus(lateral.scale(hemWidth * .5f)), hem.minus(lateral.scale(hemWidth * .5f)));
        Arm leftArm = arm(left, pose[leftFirst ? LEFT_ELBOW : RIGHT_ELBOW], pose[leftFirst ? LEFT_WRIST : RIGHT_WRIST],
            center, lateral, down, width, length, true);
        Arm rightArm = arm(right, pose[leftFirst ? RIGHT_ELBOW : LEFT_ELBOW], pose[leftFirst ? RIGHT_WRIST : LEFT_WRIST],
            center, lateral, down, width, length, false);
        return new Fit(torso, leftArm, rightArm, width);
    }

    private static Arm arm(Point shoulder, Point elbow, Point wrist, Point center, Point lateral,
                           Point down, float width, float length, boolean left) {
        if (!elbow.visible()) return null;
        Point upperVector = elbow.minus(shoulder);
        if (upperVector.length() < width * .14f || upperVector.length() > width * 1.7f) return null;
        Point upperDirection = upperVector.unit();
        Point lowerVector = wrist.minus(elbow);
        boolean hasWrist = wrist.visible() && lowerVector.length() >= width * .13f && lowerVector.length() < width * 1.7f;
        Point lowerDirection = hasWrist ? lowerVector.unit() : upperDirection;
        Point upperNormal = upperDirection.normal(), lowerNormal = lowerDirection.normal();
        Point sleeveStart = shoulder.minus(upperDirection.scale(width * .095f));
        Point startNormal = upperNormal.scale(width * .165f);
        Point upperEnd = elbow.plus(upperDirection.scale(width * .085f));
        float[] upper = band(sleeveStart, startNormal, upperEnd, upperNormal.scale(width * .126f));
        float[] lower = null;
        boolean front = false;
        if (hasWrist) {
            Point cuff = wrist.minus(lowerDirection.scale(width * .038f));
            lower = band(elbow.minus(lowerDirection.scale(width * .085f)), lowerNormal.scale(width * .128f), cuff,
                lowerNormal.scale(width * .086f));
            Point middle = elbow.interpolate(wrist, .64f).minus(center);
            Point end = wrist.minus(center);
            float side = left ? 1 : -1;
            front = (inside(middle, lateral, down, width, length) || inside(end, lateral, down, width, length))
                && lowerDirection.dot(lateral) * side > .20f;
        }
        return new Arm(upper, lower, hasWrist ? wrist : null, lowerDirection, front);
    }

    private static boolean inside(Point point, Point lateral, Point down, float width, float length) {
        float along = point.dot(down);
        return Math.abs(point.dot(lateral)) < width * .52f && along > -width * .10f && along < length;
    }

    private static boolean inFrame(Point p, int width, int height) {
        return p.visible() && p.x > 0 && p.x < width && p.y > 0 && p.y < height;
    }

    private static float[] band(Point start, Point startNormal, Point end, Point endNormal) {
        return quad(start.minus(startNormal), start.plus(startNormal), end.plus(endNormal), end.minus(endNormal));
    }

    private static float[] quad(Point a, Point b, Point c, Point d) {
        return new float[] {a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y};
    }

    private static float clamp(float value, float min, float max) { return Math.max(min, Math.min(max, value)); }
}
