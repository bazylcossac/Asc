import { CTA } from "@/components/LandingPage/CTA";
import { Features } from "@/components/LandingPage/Features";
import { Footer } from "@/components/LandingPage/Footer";
import Header from "@/components/LandingPage/Header";
import { Hero } from "@/components/LandingPage/Hero";
import { HowItWorks } from "@/components/LandingPage/HowItWorks";

const Home = async () => {
  return (
    <div className="min-h-screen bg-black w-screen">
      <Header />
      <Hero />
      <Features />
      <HowItWorks />
      <CTA />
      <Footer />
    </div>
  );
};

export default Home;
