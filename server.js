const express = require("express");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");
const { RekognitionClient, DetectLabelsCommand } = require("@aws-sdk/client-rekognition");
require("dotenv").config();

const app = express();

app.use(express.static(__dirname));

// AWS CONFIG
console.log("AWS_ACCESS_KEY_ID:", process.env.AWS_ACCESS_KEY_ID ? "set" : "not set");
const rekognition = new RekognitionClient({
  region: process.env.AWS_REGION || "ap-northeast-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
  }
});

// folders
if (!fs.existsSync("uploads")) fs.mkdirSync("uploads");
if (!fs.existsSync("frames")) fs.mkdirSync("frames");

// multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, "uploads/"),
  filename: (req, file, cb) =>
    cb(null, Date.now() + path.extname(file.originalname)),
});

const upload = multer({ storage });

// home
app.get("/", (req, res) => {
  res.send("Server working 🚀");
});

// 🎯 STEP 1: Extract frames (1 sec = 1 image)
const extractFrames = (inputPath) => {
  return new Promise((resolve, reject) => {
    const cmd = `"C:\\ffmpeg\\ffmpeg-8.1-essentials_build\\bin\\ffmpeg.exe" -y -i "${inputPath}" -vf "fps=1,scale=trunc(iw/2)*2:trunc(ih/2)*2" frames/frame_%03d.jpg`;

    exec(cmd, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

// 🎯 STEP 2: Rekognition on each image
const detectFrames = async () => {
  const files = fs.readdirSync("frames");

  const results = [];

  for (let file of files) {
    const img = fs.readFileSync(`frames/${file}`);

    const params = {
      Image: { Bytes: img },
      MaxLabels: 5,
      MinConfidence: 70
    };

    const command = new DetectLabelsCommand(params);
    const data = await rekognition.send(command);

    results.push({
      frame: file,
      labels: data.Labels.map(l => ({
        name: l.Name,
        confidence: l.Confidence
      }))
    });
  }

  return results;
};

// save result to JSON
const saveResult = (data) => {
  fs.writeFileSync("result.json", JSON.stringify(data, null, 2));
};

// 🟢 UPLOAD API
app.post("/upload", upload.single("video"), async (req, res) => {
  try {
    if (!req.file) return res.send("No file ❌");

    const input = req.file.path.replace(/\\/g, "/");

    console.log("Extracting frames...");

    // clear old frames
    fs.readdirSync("frames").forEach(f => fs.unlinkSync(`frames/${f}`));

    // step 1
    await extractFrames(input);

    console.log("Running Rekognition...");

    // step 2
    const result = await detectFrames();

    saveResult(result);

    // clean output
    const clean = result.map(f => {
      const person =
        f.labels.find(l => l.name === "Man") ||
        f.labels.find(l => l.name === "Woman");

      return {
        frame: f.frame,
        topLabel: f.labels[0]?.name,
        emotion: f.labels.find(l => 
          ["Happy", "Sad", "Angry", "Crying"].includes(l.name)
        )?.name || "None",
        person: person ? person.name : "Unknown"
      };
    });

    // analytics
    const total = clean.length;
    const sadCount = clean.filter(f => f.emotion === "Sad").length;
    const sadPercent = ((sadCount / total) * 100).toFixed(2);
    const hasCrying = clean.some(f => f.emotion === "Crying");

    if (hasCrying) {
      console.log("🚨 ALERT: Crying detected!");
    }

    res.send({
      message: "Done ✅",
      totalFrames: total,
      sadPercent: sadPercent,
      alert: hasCrying ? "Crying detected 🚨" : null,
      data: clean
    });

  } catch (err) {
    console.log(err);
    res.send("Error ❌");
  }
});

// server
app.listen(3000, () => {
  console.log("Server running on port 3000 🚀");
});