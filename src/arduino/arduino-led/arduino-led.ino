#include <LiquidCrystal.h>

LiquidCrystal lcd(8, 9, 4, 5, 6, 7);

const int LED_PIN{11};
String statusText{""};
bool statusScrolling{false};
unsigned int statusOffset{0};
unsigned long lastStatusScroll{0};
const unsigned long STATUS_SCROLL_MS{350};

void drawStatus() {
    String tickerText{statusText + "    "};
    lcd.setCursor(0, 1);

    for (int i = 0; i < 16; ++i) {
        int characterIndex = (statusOffset + i) % tickerText.length();
        lcd.print(tickerText[characterIndex]);
    }
}

void showStatus(const String &text) {
    if (statusScrolling && statusText == text) return;

    statusText = text;
    statusOffset = 0;
    lastStatusScroll = millis();
    statusScrolling = true;

    lcd.setCursor(0, 0);
    lcd.print("J.A.R.V.I.S. ");
    drawStatus();
}

void setup() {
    pinMode(LED_PIN, OUTPUT);
    digitalWrite(LED_PIN, LOW);

    lcd.begin(16, 2);

    Serial.begin(9600);
}

void loop() {
    if (Serial.available() > 0) {
        String command = Serial.readStringUntil('\n');

        if (command == "ON") {
            digitalWrite(LED_PIN, HIGH);
            Serial.println("LED ON");
        } else if (command == "OFF") {
            digitalWrite(LED_PIN, LOW);
            Serial.println("LED OFF");
        } else if (command.startsWith("LCD_FRAME:") && command.length() == 42) {
            statusScrolling = false;

            lcd.setCursor(0, 0);
            lcd.print(command.substring(10, 26));

            lcd.setCursor(0, 1);
            lcd.print(command.substring(26, 42));
        } else if (command == "JARVIS_ONLINE") showStatus("ONLINE - Say Jarvis");
        else if (command == "JARVIS_OFFLINE") {
            statusScrolling = false;

            lcd.clear();
            digitalWrite(LED_PIN, LOW);
        } 
        else if (command == "JARVIS_LISTENING") showStatus("LISTENING - Speak now");
        else if (command == "JARVIS_THINKING") showStatus("THINKING - Please wait"); 
        else if (command == "JARVIS_SPEAKING") showStatus("SPEAKING - Response ready");
    }

    if (statusScrolling && millis() - lastStatusScroll >= STATUS_SCROLL_MS) {
        lastStatusScroll = millis();
        statusOffset = (statusOffset + 1) % (statusText.length() + 4);
        drawStatus();
    }
}
